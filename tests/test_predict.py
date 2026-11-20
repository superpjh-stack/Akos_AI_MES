import warnings

import pytest
from sqlalchemy import select

from app import config
from app.db.models import Prediction, Project
from app.ingest import standard
from app.ingest.acos_bom import load_bom
from app.ml import predict as P
from app.ml import train as T
from app.synth.generate import load_synthetic
from tests import nonghyup

warnings.filterwarnings("ignore")
BOM_FILE = config.DATA_REAL_DIR / "농협사료_구매BOM.xlsx"


@pytest.fixture(autouse=True)
def model_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "MODEL_DIR", tmp_path)
    P._bundles.clear()


@pytest.fixture
def project(db):
    load_synthetic(db, count=60)
    standard.load(db, nonghyup.standard_book())
    return db.scalar(select(Project).where(Project.project_code == nonghyup.PROJECT_CODE))


def test_no_model_is_reported(db, project):
    with pytest.raises(P.NoActiveModel, match="학습을 먼저"):
        P.predict(db, project)


def test_predicts_real_quote_without_bom(db, project):
    mv = T.train(db)
    r = P.predict(db, project)
    assert r.model["version"] == mv.version and r.model["data_stage"] == "synthetic" and r.model["n_synthetic"] == 60
    assert r.bom_used is False and r.formula_cost == 410_714_286
    assert 100_000_000 < r.cost["low"] <= r.cost["pred"] <= r.cost["high"] < 900_000_000
    assert 60 < r.days["low"] <= r.days["pred"] <= r.days["high"] < 500 and r.days["requested"] == 200
    for target, unit in (("cost", "ratio"), ("days", "days")):
        factors = r.factors[target]
        assert len(factors) == 5 and all(f["unit"] == unit for f in factors)
        assert all(f["label"] != f["feature"] for f in factors)  # 한글 이름이 붙는다
        effects = [abs(f["effect"]) for f in factors]
        assert effects == sorted(effects, reverse=True) and effects[0] > 0
    assert r.features["bom_rows"] is None and r.features["md_total"] == 510
    assert P.predict(db, project).cost == r.cost  # 같은 입력이면 같은 결과


def test_prediction_is_saved_with_model_version(db, project):
    mv = T.train(db)
    r = P.predict(db, project)
    row = P.save_prediction(db, project.quotes[0], r, margin_rate=0.2, risk={"overall": "정상"})
    saved = db.scalar(select(Prediction).where(Prediction.quote_id == project.quotes[0].id))
    assert saved.id == row.id and saved.model_version_id == mv.id and saved.is_synthetic is False
    assert saved.cost_pred == r.cost["pred"] and saved.days_pred == r.days["pred"] and saved.formula_cost == 410_714_286
    assert saved.shap_cost[0]["label"] and saved.features["total_units"] == 12 and saved.risk == {"overall": "정상"}


@pytest.mark.skipif(not BOM_FILE.exists(), reason="data/real/농협사료_구매BOM.xlsx 없음")
def test_bom_is_used_when_attached(db, project):
    T.train(db)
    load_bom(db, project, BOM_FILE, {"벌크이송용": 1, "지대 이송용": 2, "마이크로도징": 3})
    r = P.predict(db, project)
    assert r.bom_used is True and r.features["bom_rows"] == 194 and r.features["bom_purchase_ratio"] is None
