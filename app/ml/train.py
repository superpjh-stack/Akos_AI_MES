"""학습·앙상블·평가. 절차는 docs/설계/02-모델.md 4~8절.

1) 납품일 순 분할 → 2) 세 모델 학습 → 3) 검증 오차로 가중치 → 4) 시험 구간 지표(보고하는 값)
→ 5) 검증·시험 오차로 예측 범위 → 6) 전체 자료로 다시 학습해 운영 모델로 저장.
"""

from dataclasses import dataclass, field
from datetime import datetime, timezone

import joblib
import numpy as np
import pandas as pd
import shap
from lightgbm import LGBMRegressor
from sklearn.ensemble import RandomForestRegressor
from sklearn.model_selection import KFold
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session
from xgboost import XGBRegressor

from app import config
from app.db.models import ExpertFactor, ModelVersion
from app.ml import features as F
from app.ml import metrics as M
from app.synth.generate import TRUE_FACTORS

SEED = 42
TARGET_COLUMN = {"cost": "actual_cost", "days": "actual_days"}


class NotEnoughData(Exception):
    pass


def make_models() -> dict:
    return {
        "xgboost": XGBRegressor(n_estimators=300, max_depth=4, learning_rate=0.05, subsample=0.9,
                                colsample_bytree=0.9, random_state=SEED, n_jobs=2),
        "random_forest": RandomForestRegressor(n_estimators=300, min_samples_leaf=2, random_state=SEED, n_jobs=2),
        "lightgbm": LGBMRegressor(n_estimators=300, learning_rate=0.05, num_leaves=15, min_child_samples=5,
                                  subsample=0.9, subsample_freq=1, colsample_bytree=0.9, random_state=SEED,
                                  n_jobs=2, verbose=-1),
    }


@dataclass
class Ensemble:
    target: str  # cost / days
    models: dict = field(default_factory=dict)
    weights: dict = field(default_factory=dict)

    @property
    def log_target(self) -> bool:
        return self.target == "cost"  # 원가는 규모 차이가 커서 로그로 학습한다

    def fit(self, x: pd.DataFrame, y) -> "Ensemble":
        y = np.log(np.asarray(y, float)) if self.log_target else np.asarray(y, float)
        self.models = {name: model.fit(x, y) for name, model in make_models().items()}
        return self

    def predict_each(self, x: pd.DataFrame) -> dict:
        return {n: (np.exp(m.predict(x)) if self.log_target else m.predict(x)) for n, m in self.models.items()}

    def predict(self, x: pd.DataFrame) -> np.ndarray:
        raw = sum(self.weights[n] * m.predict(x) for n, m in self.models.items())
        return np.exp(raw) if self.log_target else raw

    def set_weights(self, x_val: pd.DataFrame, y_val) -> dict:
        """검증 오차가 작은 모델에 큰 가중치를 준다."""
        y_val = np.asarray(y_val, float)
        errors = {}
        for name, pred in self.predict_each(x_val).items():
            errors[name] = M.cost_metrics(y_val, pred)["cost_mape"] if self.target == "cost" else M.days_metrics(y_val, pred)["days_mae"]
        inverse = {n: 1 / max(e, 1e-9) for n, e in errors.items()}
        self.weights = {n: v / sum(inverse.values()) for n, v in inverse.items()}
        return errors

    def shap_frame(self, x: pd.DataFrame) -> pd.DataFrame:
        """앙상블 가중치로 합친 SHAP 값. 원-핫 열은 원래 변수로 다시 묶는다. (원가는 로그 공간 값)"""
        total = np.zeros(x.shape)
        for name, model in self.models.items():
            total += self.weights[name] * np.asarray(shap.TreeExplainer(model).shap_values(x))
        frame = pd.DataFrame(total, columns=x.columns, index=x.index)
        return frame.T.groupby(F.source_feature).sum().T

    def base_value(self, x: pd.DataFrame) -> float:
        """SHAP 값을 더하기 전의 출발값. 예측 = 출발값 + SHAP 합 (원가는 로그 공간).

        라이브러리가 주는 expected_value는 XGBoost에서 0.2%쯤 어긋나, 예측에서 SHAP 합을 빼서 구한다.
        """
        raw = sum(self.weights[n] * m.predict(x) for n, m in self.models.items())
        return float(np.mean(raw - self.shap_frame(x).sum(axis=1).to_numpy()))


@dataclass
class ModelBundle:
    columns: list[str]
    cost: Ensemble
    days: Ensemble
    intervals: dict  # {"cost": (r10, r90), "days": (d10, d90)}
    importance: dict  # {"cost": {feature: mean|SHAP|}, "days": {...}}
    info: dict = field(default_factory=dict)

    def ensemble(self, target: str) -> Ensemble:
        return self.cost if target == "cost" else self.days


def decide_stage(n_real: int) -> str:
    if n_real >= config.STAGE_REAL_MIN_REAL:
        return "real"
    return "mixed" if n_real >= config.STAGE_MIXED_MIN_REAL else "synthetic"


def _fit_and_weigh(train: pd.DataFrame, val: pd.DataFrame, columns: list[str]) -> tuple[dict, dict]:
    ensembles, val_errors = {}, {}
    for target, column in TARGET_COLUMN.items():
        e = Ensemble(target).fit(F.encode(train, columns), train[column])
        val_errors[target] = e.set_weights(F.encode(val, columns), val[column])
        ensembles[target] = e
    return ensembles, val_errors


def _intervals(actual: dict, pred: dict) -> dict:
    ratio = np.asarray(actual["cost"]) / np.asarray(pred["cost"])
    diff = np.asarray(actual["days"]) - np.asarray(pred["days"])
    return {
        "cost": [float(np.quantile(ratio, 0.10)), float(np.quantile(ratio, 0.90))],
        "days": [float(np.quantile(diff, 0.10)), float(np.quantile(diff, 0.90))],
    }


def _importance(ensembles: dict, frame: pd.DataFrame, columns: list[str]) -> dict:
    x = F.encode(frame, columns)
    out = {}
    for target, e in ensembles.items():
        mean_abs = e.shap_frame(x).abs().mean().sort_values(ascending=False)
        out[target] = {k: float(v) for k, v in mean_abs.items()}
    return out


def _expert_factors(session: Session, stage: str) -> tuple[dict, str | None]:
    rows = session.scalars(select(ExpertFactor).order_by(ExpertFactor.target, ExpertFactor.rank)).all()
    if rows:
        return {t: [r.feature for r in rows if r.target == t] for t in ("cost", "days")}, "expert"
    if stage == "synthetic":
        return TRUE_FACTORS, "synthetic_rule"
    return {"cost": [], "days": []}, None


def explain_metrics(session: Session, importance: dict, stage: str) -> dict:
    expert, basis = _expert_factors(session, stage)
    out = {"explain_basis": basis}
    for target in ("cost", "days"):
        result = M.explainability(list(importance[target]), expert[target])
        out[f"explain_{target}_match"] = result["match"]
        out[f"explain_{target}_rho"] = result["rho"]
    return out


def evaluate(df: pd.DataFrame, stage: str, include_synthetic: bool = True) -> dict:
    """단계에 맞게 나누어 학습·평가하고, 가중치·지표·예측 범위·중요도를 돌려준다."""
    real, synth = df[~df["is_synthetic"]], df[df["is_synthetic"]]
    columns = list(F.encode(df).columns)

    if stage == "mixed":
        # 실제 프로젝트를 5묶음으로 나눠 교차 검증한다. 가상은 항상 학습 쪽에만 둔다.
        real = real.sort_values("delivered_date").reset_index(drop=True)
        actual, pred = {"cost": [], "days": []}, {"cost": [], "days": []}
        weight_sum = {"cost": {}, "days": {}}
        folds = KFold(n_splits=5, shuffle=True, random_state=SEED)
        shap_rows = []
        for fit_idx, test_idx in folds.split(real):
            pool = pd.concat([synth, real.iloc[fit_idx]])
            train, val, extra = F.time_split(pool, 0.85, 0.15)
            ensembles, _ = _fit_and_weigh(pd.concat([train, extra]), val, columns)
            held = real.iloc[test_idx]
            for target, column in TARGET_COLUMN.items():
                actual[target] += list(held[column])
                pred[target] += list(ensembles[target].predict(F.encode(held, columns)))
                for name, w in ensembles[target].weights.items():
                    weight_sum[target][name] = weight_sum[target].get(name, 0) + w / 5
            shap_rows.append((ensembles, held))
        weights = weight_sum
        importance_frames = {t: [] for t in TARGET_COLUMN}
        for ensembles, held in shap_rows:
            for t, e in ensembles.items():
                importance_frames[t].append(e.shap_frame(F.encode(held, columns)).abs())
        importance = {t: {k: float(v) for k, v in pd.concat(fr).mean().sort_values(ascending=False).items()}
                      for t, fr in importance_frames.items()}
        measured = M.cost_metrics(actual["cost"], pred["cost"]) | M.days_metrics(actual["days"], pred["days"])
        return {"columns": columns, "weights": weights, "metrics": measured, "intervals": _intervals(actual, pred),
                "importance": importance, "eval_data": "real", "n_eval": len(real),
                "n_eval_real": len(real), "n_eval_synthetic": 0, "val_errors": None}

    if stage == "real":
        train, val, test = F.time_split(real)
        if include_synthetic:
            train = pd.concat([synth, train])
    else:
        train, val, test = F.time_split(df)
    n_eval_synthetic = int(test["is_synthetic"].sum())
    n_eval_real = len(test) - n_eval_synthetic
    if not n_eval_synthetic:
        eval_data = "real"
    elif not n_eval_real:
        eval_data = "synthetic"
    else:
        eval_data = "mixed"

    ensembles, val_errors = _fit_and_weigh(train, val, columns)
    x_test = F.encode(test, columns)
    test_pred = {t: ensembles[t].predict(x_test) for t in TARGET_COLUMN}
    measured = M.cost_metrics(test["actual_cost"], test_pred["cost"]) | M.days_metrics(test["actual_days"], test_pred["days"])
    for name, p in ensembles["cost"].predict_each(x_test).items():
        measured[f"cost_mape_{name}"] = M.cost_metrics(test["actual_cost"], p)["cost_mape"]
    for name, p in ensembles["days"].predict_each(x_test).items():
        measured[f"days_mae_{name}"] = M.days_metrics(test["actual_days"], p)["days_mae"]
    # 기준선: 양식 산출 원가를 그대로 원가로, 요청 납기를 그대로 소요일수로 본 경우
    measured["cost_mape_baseline_formula"] = M.cost_metrics(test["actual_cost"], test["formula_cost"])["cost_mape"]
    with_request = test[test["requested_days"].notna()]
    if len(with_request):
        measured["days_mae_baseline_requested"] = M.days_metrics(with_request["actual_days"], with_request["requested_days"])["days_mae"]

    both = pd.concat([val, test])
    x_both = F.encode(both, columns)
    intervals = _intervals(
        {"cost": both["actual_cost"], "days": both["actual_days"]},
        {t: ensembles[t].predict(x_both) for t in TARGET_COLUMN},
    )
    return {"columns": columns, "weights": {t: e.weights for t, e in ensembles.items()}, "metrics": measured,
            "intervals": intervals, "importance": _importance(ensembles, test, columns), "eval_data": eval_data,
            "n_eval": len(test), "n_eval_real": n_eval_real, "n_eval_synthetic": n_eval_synthetic,
            "val_errors": val_errors,
            "split": {"train": len(train), "val": len(val), "test": len(test)}}


def train(session: Session, include_synthetic: bool = True) -> ModelVersion:
    """학습하고 새 모델 버전을 운영 모델로 만든다."""
    df = F.build_dataset(session, include_synthetic=include_synthetic)
    n_real = int((~df["is_synthetic"]).sum())
    stage = decide_stage(n_real)
    if len(df) < config.MIN_TRAIN_ROWS:
        raise NotEnoughData(
            f"학습 가능한 프로젝트가 {len(df)}건입니다. {config.MIN_TRAIN_ROWS}건 이상이어야 합니다 "
            "(완료 상태이고 정산 원가·납품일·확정 견적이 있는 프로젝트)."
        )
    result = evaluate(df, stage, include_synthetic)

    # 운영 모델: 같은 설정으로 전체 자료를 다시 학습한다
    columns = result["columns"]
    final = {}
    for target, column in TARGET_COLUMN.items():
        final[target] = Ensemble(target, weights=result["weights"][target]).fit(F.encode(df, columns), df[column])

    version = (session.scalar(select(func.max(ModelVersion.version))) or 0) + 1
    metrics = result["metrics"] | explain_metrics(session, result["importance"], stage)
    metrics |= {"n_eval": result["n_eval"], "n_eval_real": result["n_eval_real"],
                "n_eval_synthetic": result["n_eval_synthetic"], "split": result.get("split"), "intervals": result["intervals"],
                "importance": {t: dict(list(v.items())[:15]) for t, v in result["importance"].items()}}
    n_synth = int(df["is_synthetic"].sum())
    bundle = ModelBundle(columns, final["cost"], final["days"], result["intervals"], result["importance"],
                         info={"version": version, "data_stage": stage, "eval_data": result["eval_data"],
                               "n_real": n_real, "n_synthetic": n_synth})
    config.MODEL_DIR.mkdir(parents=True, exist_ok=True)
    path = config.MODEL_DIR / f"model_v{version}.joblib"
    joblib.dump(bundle, path)

    session.execute(update(ModelVersion).values(is_active=False))
    row = ModelVersion(
        version=version, trained_at=datetime.now(timezone.utc), data_stage=stage, n_real=n_real, n_synthetic=n_synth,
        eval_data=result["eval_data"], metrics=metrics, weights=result["weights"], artifact_path=str(path),
        is_active=True, is_synthetic=(stage == "synthetic"),
    )
    session.add(row)
    session.flush()
    return row


def load_bundle(model_version: ModelVersion) -> ModelBundle:
    return joblib.load(model_version.artifact_path)


def active_model(session: Session) -> ModelVersion | None:
    return session.scalar(select(ModelVersion).where(ModelVersion.is_active))


def main() -> None:
    from app.db.session import init_db, session_scope

    init_db()
    with session_scope() as s:
        mv = train(s)
        m = mv.metrics
        print(f"모델 v{mv.version} · 단계 {mv.data_stage} · 실제 {mv.n_real}건 / 가상 {mv.n_synthetic}건 · 평가 자료 {mv.eval_data} · 분할 {m['split']}")
        for key, j in M.judge(m, mv.eval_data).items():
            value = "-" if j["value"] is None else f"{j['value']:.1f}"
            print(f"  {j['label']}: {value} (목표 {j['goal']}) → {j['verdict']}")
        print(f"  원가 MAE {m['cost_mae'] / 1e6:.1f}백만, 납기 RMSE {m['days_rmse']:.1f}일")
        print("  모델별 원가 MAPE:", {k[10:]: round(v, 1) for k, v in m.items() if k.startswith("cost_mape_")})
        print("  모델별 납기 MAE:", {k[9:]: round(v, 1) for k, v in m.items() if k.startswith("days_mae_")})
        print("  가중치:", {t: {k: round(v, 2) for k, v in w.items()} for t, w in mv.weights.items()})
        print("  예측 범위:", m["intervals"])
        for t in ("cost", "days"):
            print(f"  중요 변수({t}):", [F.label(k) for k in list(m["importance"][t])[:6]])


if __name__ == "__main__":
    # 모듈로 다시 불러 실행한다. 여기서 바로 학습하면 모델 파일에 클래스가 __main__ 소속으로 저장되어
    # API나 화면에서 그 파일을 읽지 못한다.
    from app.ml.train import main as _main

    _main()
