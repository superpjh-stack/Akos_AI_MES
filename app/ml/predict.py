"""견적 한 건의 원가·소요일수 예측과 영향요인. docs/설계/02-모델.md 6·7절."""

import math
from dataclasses import asdict, dataclass, field

import numpy as np
import pandas as pd
from sqlalchemy.orm import Session

from app.db.models import ModelVersion, Prediction, Project, Quote
from app.ml import features as F
from app.ml import train as T

TOP_FACTORS = 5
_bundles: dict[str, T.ModelBundle] = {}


class NoActiveModel(Exception):
    def __init__(self):
        super().__init__("운영 중인 예측 모델이 없습니다. 모델 관리에서 학습을 먼저 실행하세요.")


@dataclass
class PredictionResult:
    model_version_id: int
    model: dict
    bom_used: bool
    formula_cost: int
    cost: dict  # pred / low / high
    days: dict  # pred / low / high / requested
    factors: dict  # {"cost": [...], "days": [...]}
    features: dict = field(default_factory=dict)

    def as_dict(self) -> dict:
        return asdict(self)


def get_bundle(mv: ModelVersion) -> T.ModelBundle:
    if mv.artifact_path not in _bundles:
        _bundles[mv.artifact_path] = T.load_bundle(mv)
    return _bundles[mv.artifact_path]


def model_info(mv: ModelVersion) -> dict:
    # Older synthetic-stage runs called every holdout with any real sample "real".
    # Exact composition cannot always be recovered from aggregate training counts.
    metrics = mv.metrics or {}
    eval_data = mv.eval_data
    if (mv.data_stage == "synthetic" and eval_data == "real" and mv.n_synthetic
            and "n_eval_synthetic" not in metrics):
        n_eval = metrics.get("n_eval")
        eval_data = "mixed" if isinstance(n_eval, int) and n_eval > mv.n_real else "unknown"
    return {
        "version": mv.version, "data_stage": mv.data_stage, "eval_data": eval_data, "n_real": mv.n_real,
        "n_synthetic": mv.n_synthetic, "trained_at": mv.trained_at.isoformat() if mv.trained_at else None,
        "weights": mv.weights or {},
    }


def _factors(ensemble: T.Ensemble, x: pd.DataFrame, f: dict) -> list[dict]:
    row = ensemble.shap_frame(x).iloc[0]
    top = row.reindex(row.abs().sort_values(ascending=False).index)[:TOP_FACTORS]
    out = []
    for feature, value in top.items():
        if ensemble.log_target:  # 로그 공간의 기여를 "원가를 몇 % 올렸는지"로 바꾼다
            effect, unit = float(math.exp(value) - 1), "ratio"
        else:
            effect, unit = float(value), "days"
        out.append({"feature": feature, "label": F.label(feature), "effect": effect, "unit": unit,
                    "value": F.display_value(feature, f)})
    return out


def predict(session: Session, project: Project, quote: Quote | None = None) -> PredictionResult:
    mv = T.active_model(session)
    if mv is None:
        raise NoActiveModel()
    bundle = get_bundle(mv)
    quote = quote or F.latest_quote(project)
    f = F.project_features(session, project, quote)
    x = F.encode(pd.DataFrame([f])[F.FEATURES], bundle.columns)

    cost = float(bundle.cost.predict(x)[0])
    days = float(bundle.days.predict(x)[0])
    r10, r90 = bundle.intervals["cost"]
    d10, d90 = bundle.intervals["days"]
    clean = {k: (None if isinstance(v, float) and math.isnan(v) else (v.item() if isinstance(v, np.generic) else v))
             for k, v in f.items()}
    return PredictionResult(
        model_version_id=mv.id, model=model_info(mv), bom_used=f["has_bom"] == 1, formula_cost=round(f["formula_cost"]),
        cost={"pred": round(cost), "low": round(cost * min(r10, 1.0)), "high": round(cost * max(r90, 1.0))},
        days={"pred": round(days), "low": round(days + min(d10, 0)), "high": round(days + max(d90, 0)),
              "requested": F.display_value("requested_days", f)},
        factors={"cost": _factors(bundle.cost, x, f), "days": _factors(bundle.days, x, f)},
        features=clean,
    )


def save_prediction(session: Session, quote: Quote, result: PredictionResult, margin_rate: float | None = None,
                    risk: dict | None = None, similar: list | None = None) -> Prediction:
    row = Prediction(
        quote=quote, model_version_id=result.model_version_id, cost_pred=result.cost["pred"], cost_low=result.cost["low"],
        cost_high=result.cost["high"], days_pred=result.days["pred"], days_low=result.days["low"],
        days_high=result.days["high"], formula_cost=result.formula_cost, margin_rate=margin_rate, risk=risk or {},
        shap_cost=result.factors["cost"], shap_days=result.factors["days"], similar=similar or [],
        bom_used=result.bom_used, features=result.features, is_synthetic=quote.is_synthetic,
    )
    session.add(row)
    session.flush()
    return row
