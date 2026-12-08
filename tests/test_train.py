import warnings

import numpy as np
import pytest
from sqlalchemy import select, update

from app import config
from app.db.models import BomLine, ExpertFactor, ModelVersion, Project, ProjectItem, Quote, QuoteLine, Settlement
from app.ml import features as F
from app.ml import metrics as M
from app.ml import train as T
from app.synth.generate import load_synthetic

warnings.filterwarnings("ignore")


@pytest.fixture(autouse=True)
def model_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "MODEL_DIR", tmp_path)


def _make_real(db, n):
    """가상 프로젝트 n건을 실제 프로젝트인 것처럼 표시한다 (단계 전환 시험용)."""
    ids = list(db.scalars(select(Project.id).where(Project.is_synthetic).order_by(Project.order_date.desc()).limit(n)))
    db.execute(update(Project).where(Project.id.in_(ids)).values(is_synthetic=False))
    db.expire_all()


def test_cost_and_days_metrics():
    c = M.cost_metrics([100, 200], [110, 180])
    assert c["cost_mape"] == pytest.approx(10.0) and c["cost_mae"] == 15 and c["cost_accuracy"] == pytest.approx(90.0)
    d = M.days_metrics([100, 100, 100, 100], [95, 105, 106, 80])
    assert d["days_hit_rate"] == 50.0 and d["days_mae"] == 9.0 and d["days_rmse"] == pytest.approx(np.sqrt(121.5))


def test_explainability_match_and_rank():
    ai = ["a", "b", "x", "c", "y", "d"]
    r = M.explainability(ai, ["a", "b", "c", "d"])
    assert r["match"] == 75.0 and r["rho"] == pytest.approx(1.0) and r["n"] == 4
    assert M.explainability(ai, ["d", "c", "b", "a"])["rho"] == pytest.approx(-1.0)
    assert M.explainability(ai, ["zzz"])["match"] == 0.0
    assert M.explainability(ai, []) == {"match": None, "rho": None, "n": 0}


def test_judge_never_claims_goal_on_synthetic():
    m = {"cost_mape": 3.0, "cost_accuracy": 97.0, "days_hit_rate": 99.0, "days_mae": 1.0}
    assert {v["verdict"] for k, v in M.judge(m, "synthetic").items() if v["value"] is not None} == {"가상 기준"}
    real = M.judge(m | {"days_hit_rate": 60.0}, "real")
    assert real["cost_mape"]["verdict"] == "달성" and real["days_hit_rate"]["verdict"] == "미달"
    assert real["explain_cost_match"]["verdict"] == "계산 안 됨"


def test_stage_boundaries():
    assert [T.decide_stage(n) for n in (0, 9, 10, 29, 30, 500)] == ["synthetic", "synthetic", "mixed", "mixed", "real", "real"]


def test_train_on_synthetic_records_version_and_metrics(db):
    load_synthetic(db, count=60)
    mv = T.train(db)
    assert (mv.version, mv.is_active, mv.data_stage, mv.eval_data) == (1, True, "synthetic", "synthetic")
    assert (mv.n_real, mv.n_synthetic) == (0, 60) and mv.metrics["split"] == {"train": 42, "val": 9, "test": 9}
    for key in ("cost_mape", "cost_mae", "days_hit_rate", "days_mae", "days_rmse", "explain_cost_match", "explain_days_match"):
        assert mv.metrics[key] is not None and mv.metrics[key] >= 0
    assert mv.metrics["explain_basis"] == "synthetic_rule"
    assert mv.metrics["cost_mape"] < mv.metrics["cost_mape_baseline_formula"]  # 양식 산출을 그대로 쓰는 것보다는 낫다
    for target in ("cost", "days"):
        assert set(mv.weights[target]) == {"xgboost", "random_forest", "lightgbm"}
        assert sum(mv.weights[target].values()) == pytest.approx(1.0)
    low, high = mv.metrics["intervals"]["cost"]
    assert low < 1 < high or low < high

    bundle = T.load_bundle(mv)
    df = F.build_dataset(db)
    x = F.encode(df.head(5), bundle.columns)
    assert x.isna().any().any()  # 빈값이 있는 행으로도 예측된다
    cost, days = bundle.cost.predict(x), bundle.days.predict(x)
    assert (cost > 1e6).all() and (days > 10).all()
    shap_frame = bundle.cost.shap_frame(x)
    assert "industry" in shap_frame.columns and "equipment_mix" in shap_frame.columns
    assert not [c for c in shap_frame.columns if "=" in c or c.startswith("share_")]
    np.testing.assert_allclose(np.exp(bundle.cost.base_value(x) + shap_frame.sum(axis=1)), cost, rtol=1e-3)


def test_retrain_makes_new_active_version(db):
    load_synthetic(db, count=40)
    first, second = T.train(db), T.train(db)
    db.refresh(first)
    assert (first.version, first.is_active) == (1, False) and (second.version, second.is_active) == (2, True)
    assert T.active_model(db).version == 2


def test_refuses_when_too_few_projects(db):
    load_synthetic(db, count=12)
    with pytest.raises(T.NotEnoughData, match="12건"):
        T.train(db)
    assert db.scalar(select(ModelVersion)) is None


def test_expert_factors_replace_synthetic_rule(db):
    load_synthetic(db, count=40)
    db.add_all([ExpertFactor(target="cost", feature="formula_cost", rank=1), ExpertFactor(target="cost", feature="nope", rank=2)])
    db.flush()
    mv = T.train(db)
    assert mv.metrics["explain_basis"] == "expert" and mv.metrics["explain_cost_match"] in (0.0, 50.0, 100.0)
    assert mv.metrics["explain_days_match"] is None


def test_mixed_stage_evaluates_on_real_only(db):
    load_synthetic(db, count=60)
    _make_real(db, 12)
    mv = T.train(db)
    assert (mv.data_stage, mv.eval_data, mv.n_real, mv.n_synthetic) == ("mixed", "real", 12, 48)
    assert mv.metrics["n_eval"] == 12 and mv.metrics["explain_basis"] is None
    assert M.judge(mv.metrics, mv.eval_data)["cost_mape"]["verdict"] in ("달성", "미달")


def test_real_stage_can_drop_synthetic(db):
    load_synthetic(db, count=70)
    _make_real(db, 40)
    with_synth = T.train(db)
    assert (with_synth.data_stage, with_synth.n_real, with_synth.n_synthetic) == ("real", 40, 30)
    assert with_synth.metrics["split"] == {"train": 28 + 30, "val": 6, "test": 6} and with_synth.eval_data == "real"
    only_real = T.train(db, include_synthetic=False)
    assert (only_real.n_real, only_real.n_synthetic) == (40, 0) and only_real.metrics["split"]["train"] == 28


def test_model_file_from_command_line_loads_elsewhere(tmp_path):
    """`python -m app.ml.train`으로 저장한 것과 같은 방식의 파일을 다른 프로세스가 읽을 수 있어야 한다."""
    import pickle

    bundle = T.ModelBundle([], T.Ensemble("cost"), T.Ensemble("days"), {}, {})
    assert pickle.dumps(bundle).count(b"__main__") == 0
    source = open(T.__file__, encoding="utf-8").read()
    tail = source[source.index('if __name__ == "__main__":'):]
    assert "from app.ml.train import main" in tail and "train(" not in tail.replace("app.ml.train", "")


def test_mixed_holdout_never_claims_real_verdict(db, client):
    load_synthetic(db, count=40)
    _, _, holdout = F.time_split(F.build_dataset(db))
    last_id = int(holdout.iloc[-1]['project_id'])
    db.execute(update(Project).where(Project.id == last_id).values(is_synthetic=False))
    db.expire_all()
    trained = client.post('/api/models/train', json={'include_synthetic':True})
    assert trained.status_code == 200, trained.text
    active = client.get('/api/models/active').json()
    assert active['data_stage'] == 'synthetic' and active['eval_data'] == 'mixed'
    assert active['metrics']['n_eval_real'] == 1 and active['metrics']['n_eval_synthetic'] == len(holdout)-1
    assert active['judgement']['cost_mape']['verdict'] == '혼합 기준'
    assert client.get('/api/models').json()[0]['eval_data'] == 'mixed'


def test_old_holdout_with_uncertain_provenance_is_not_certified(db, client):
    db.add(ModelVersion(version=1, data_stage='synthetic', eval_data='real', n_real=7, n_synthetic=31,
                        metrics={'cost_mape':1,'n_eval':6}, is_active=True))
    db.flush()
    active=client.get('/api/models/active').json()
    assert active['eval_data']=='unknown' and active['judgement']['cost_mape']['verdict']=='평가 자료 미확인'
