import math
from datetime import date

import pandas as pd
import pytest
from sqlalchemy import select

from app import config
from app.db.models import Project
from app.ingest import standard
from app.ingest.acos_bom import load_bom
from app.ml import features as F
from app.synth.generate import load_synthetic
from tests import nonghyup

BOM_FILE = config.DATA_REAL_DIR / "농협사료_구매BOM.xlsx"


@pytest.fixture
def loaded(db):
    load_synthetic(db, count=80)
    standard.load(db, nonghyup.standard_book())
    return db


def _nonghyup(db):
    return db.scalar(select(Project).where(Project.project_code == nonghyup.PROJECT_CODE))


def test_nonghyup_base_features_match_quote(loaded):
    p = _nonghyup(loaded)
    f = F.base_features(p, p.quotes[0])
    assert f["material_amount"] == 26_000_000 * 6 + 19_800_000 * 4 + 18_857_143 * 2
    assert (f["md_design"], f["md_fabrication"], f["md_assembly"], f["md_total"]) == (158, 232, 120, 510)
    assert f["formula_cost"] == 36_100_000 * 6 + 31_500_000 * 4 + 34_057_143 * 2
    assert f["transport_amount"] == 400_000 * 12 and f["total_units"] == 12 and f["n_item_types"] == 3
    assert f["main_equipment"] == "AGV" and f["share_AGV"] == 1.0 and f["share_Conveyor"] == 0.0
    assert f["n_excluded"] == 12 and f["n_material_parts"] == 6
    assert f["total_area_m2"] == pytest.approx(2.1 * 4.0 * 6 + 1.546 * 2.9 * 4 + 1.17 * 2.0 * 2)
    assert f["max_payload_ton"] == 3 and f["free_issue"] == 1 and f["install_overseas"] == 0
    assert f["has_bom"] == 0 and math.isnan(f["bom_rows"]) and math.isnan(f["max_lead_time"])
    assert math.isnan(f["install_distance_km"])


@pytest.mark.skipif(not BOM_FILE.exists(), reason="data/real/농협사료_구매BOM.xlsx 없음")
def test_real_purchase_bom_gives_counts_but_no_ratio(loaded):
    p = _nonghyup(loaded)
    load_bom(loaded, p, BOM_FILE, {"벌크이송용": 1, "지대 이송용": 2, "마이크로도징": 3})
    f = F.base_features(p, p.quotes[0])
    assert f["has_bom"] == 1 and f["bom_rows"] == 194 and f["bom_free_issue_rows"] == 3
    assert f["bom_units"] > 10 and f["bom_makers"] > 5
    assert math.isnan(f["bom_purchase_ratio"])  # 구매품만 있는 파일이라 비율을 알 수 없다
    assert math.isnan(f["max_lead_time"]) and math.isnan(f["import_ratio"])


def test_dataset_has_only_learnable_projects(loaded):
    df = F.build_dataset(loaded)
    assert len(df) == 80 and df["is_synthetic"].all()  # 농협사료 건은 정산이 없어 빠진다
    assert list(df.columns) == F.META + F.FEATURES + F.TARGETS
    assert len(F.build_dataset(loaded, include_synthetic=False)) == 0
    assert df["formula_cost"].gt(0).all() and df["main_equipment"].notna().all()
    assert df["has_bom"].isin([0, 1]).all() and 0 < df["has_bom"].mean() < 1
    assert df.loc[df["has_bom"] == 0, "bom_rows"].isna().all()
    assert df.loc[df["has_bom"] == 1, "bom_purchase_ratio"].notna().all()


def test_inputs_contain_nothing_known_only_after_delivery():
    banned = ["actual", "settle", "budget", "delivered", "total_amount", "nego", "profit"]
    assert not [c for c in F.FEATURES if any(b in c for b in banned)]


def test_own_settlement_does_not_change_own_features_but_feeds_later_ones(loaded):
    before = F.build_dataset(loaded).set_index("project_code")
    first = before.sort_values("delivered_date").index[0]
    target = loaded.scalar(select(Project).where(Project.project_code == first))
    target.settlement.actual_cost *= 3
    loaded.flush()
    after = F.build_dataset(loaded).set_index("project_code")
    pd.testing.assert_series_equal(before.loc[first, F.FEATURES], after.loc[first, F.FEATURES])
    changed = (before["hist_cost_gap"].fillna(-1) != after["hist_cost_gap"].fillna(-1))
    assert changed.any() and not changed[first]
    assert (after.loc[changed[changed].index, "quote_date"] > after.loc[first, "delivered_date"]).all()


def test_history_uses_only_earlier_deliveries():
    h = F.History([
        F.Record("A", "고객1", date(2024, 1, 1), date(2024, 6, 1), "AGV", 0.8, 10.0, 1.1),
        F.Record("B", "고객1", date(2024, 2, 1), date(2024, 7, 1), "AGV", 0.9, 20.0, 1.2),
        F.Record("C", "고객2", date(2024, 3, 1), date(2024, 8, 1), "AGV", 1.0, 30.0, float("nan")),
        F.Record("D", "고객1", date(2024, 4, 1), date(2025, 1, 1), "AGV", 5.0, 99.0, 9.0),
        F.Record("E", "고객1", date(2024, 5, 1), date(2024, 5, 20), "Lifter", 7.0, 7.0, 7.0),
    ])
    f = h.features("AGV", "고객1", date(2024, 9, 1))
    assert f["hist_cost_gap"] == pytest.approx(0.9) and f["hist_days_per_unit"] == 20.0
    assert math.isnan(f["hist_md_ratio"])  # 값이 2건뿐이라 3건 미만
    assert f["customer_orders"] == 4
    assert math.isnan(h.features("AGV", "고객1", date(2024, 7, 15))["hist_cost_gap"])  # 그때까지 납품 2건
    assert h.features("AGV", "고객1", date(2024, 9, 1), exclude="A")["customer_orders"] == 3


def test_time_split_keeps_order_and_ratio(loaded):
    df = F.build_dataset(loaded)
    train, val, test = F.time_split(df)
    assert (len(train), len(val), len(test)) == (56, 12, 12)
    assert train["delivered_date"].max() <= val["delivered_date"].min()
    assert val["delivered_date"].max() <= test["delivered_date"].min()
    assert set(train["project_code"]) | set(val["project_code"]) | set(test["project_code"]) == set(df["project_code"])


def test_encode_aligns_columns_and_keeps_missing(loaded):
    df = F.build_dataset(loaded)
    train, _, test = F.time_split(df)
    x = F.encode(train)
    assert x.shape[0] == len(train) and all(x.dtypes == float)
    assert any(c.startswith("industry=") for c in x.columns) and x["bom_rows"].isna().any()
    odd = test.head(3).copy()
    odd["industry"] = "처음 보는 산업"
    y = F.encode(odd, list(x.columns))
    assert list(y.columns) == list(x.columns)
    assert y[[c for c in y.columns if c.startswith("industry=")]].to_numpy().sum() == 0
    assert F.source_feature("industry=자동차") == "industry" and F.source_feature("share_AGV") == "equipment_mix"
    assert F.label("md_total") == "총 공수(M/D)" and all(F.label(c) != c for c in F.FEATURES)


def test_project_features_for_draft_quote(loaded):
    p = _nonghyup(loaded)
    f = F.project_features(loaded, p)
    assert set(F.FEATURES) <= set(f)
    assert f["customer_orders"] == 0  # 러셀로보틱스의 이전 프로젝트는 없다
    # 견적일(2026-06-17) 전에 납품된 가상 AGV 프로젝트가 3건 이상이라 이력 특징이 채워진다
    assert 0.5 < f["hist_cost_gap"] < 1.5 and f["hist_days_per_unit"] > 0
