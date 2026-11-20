import pytest
from sqlalchemy import select

from app.db.models import Project
from app.ingest import standard
from app.ml import features as F
from app.ml import similar as S
from app.synth.generate import load_synthetic
from tests import nonghyup


def _twin_book(code="TWIN-001"):
    """농협사료 건과 내용이 같은 다른 실제 프로젝트."""
    from io import BytesIO

    from openpyxl import load_workbook

    wb = load_workbook(BytesIO(nonghyup.standard_book()))
    for ws in wb.worksheets:
        for row in ws.iter_rows(min_row=2):
            if row[0].value == nonghyup.PROJECT_CODE:
                row[0].value = code
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


@pytest.fixture
def project(db):
    load_synthetic(db, count=60)
    standard.load(db, nonghyup.standard_book())
    return db.scalar(select(Project).where(Project.project_code == nonghyup.PROJECT_CODE))


def test_numeric_distance():
    assert S.numeric_distance(10, 10) == 0 and S.numeric_distance(10, 40) == pytest.approx(1) and S.numeric_distance(10, 400) == 1
    assert S.numeric_distance(10, 20) == pytest.approx(0.5) and S.numeric_distance(20, 10) == pytest.approx(0.5)
    assert S.numeric_distance(None, 5) is None and S.numeric_distance(float("nan"), 5) is None and S.numeric_distance(0, 5) is None


def test_compare_identical_and_missing():
    a = {"industry": "자동차", "total_units": 10, "avg_area_m2": 4.0, "avg_payload_ton": 1.0, "formula_cost": 1e8,
         "md_total": 100, "install_overseas": 0, "electrical_included": 0, "bom_rows": float("nan"), "share_AGV": 1.0}
    assert S.compare(a, dict(a))["similarity"] == 1.0 and S.compare(a, dict(a))["farthest"] == []
    b = dict(a) | {"industry": "2차전지", "share_AGV": 0.0, "share_Lifter": 1.0}
    r = S.compare(a, b)
    # 비교한 특징의 가중치 합은 12.5 (BOM 행 수는 양쪽 다 빈값이라 빠진다), 다른 것은 설비유형 구성 3 + 산업군 1
    assert r["similarity"] == pytest.approx(1 - (3 + 1) / 12.5) and r["farthest"] == ["설비유형 구성"]
    c = dict(a) | {"bom_rows": 100.0}
    assert S.compare(a, c)["similarity"] == 1.0  # 한쪽이 빈값인 특징은 비교에서 뺀다


def test_real_projects_come_first_only_when_similar_enough():
    items = [
        {"name": "가상A", "is_synthetic": True, "similarity": 0.9}, {"name": "실제B", "is_synthetic": False, "similarity": 0.7},
        {"name": "실제C", "is_synthetic": False, "similarity": 0.4}, {"name": "가상D", "is_synthetic": True, "similarity": 0.5},
    ]
    assert [c["name"] for c in S.rank(items, 5)] == ["실제B", "가상A", "가상D", "실제C"]
    assert [c["name"] for c in S.rank(items, 2)] == ["실제B", "가상A"]


def test_find_similar_for_real_quote(db, project):
    found = S.find_similar(db, project)
    assert len(found) == 5 and all(c["is_synthetic"] for c in found)
    assert project.project_code not in [c["project_code"] for c in found]
    sims = [c["similarity"] for c in found]
    assert sims == sorted(sims, reverse=True) and 0.5 < sims[0] <= 1
    for c in found:
        assert c["quote_amount"] > 0 and c["actual_cost"] > 0 and c["actual_days"] > 0
        assert len(c["closest"]) == 2 and c["name"].startswith("가상")
    top = db.get(Project, found[0]["project_id"])
    assert F.base_features(top, top.quotes[0])["share_AGV"] > 0  # 가장 비슷한 것은 AGV가 들어간 프로젝트다


def test_real_twin_is_listed_first(db, project):
    standard.load(db, _twin_book())
    found = S.find_similar(db, project)
    assert found[0]["project_code"] == "TWIN-001" and found[0]["is_synthetic"] is False
    assert found[0]["similarity"] == 1.0 and found[0]["actual_cost"] is None  # 진행 중이라 정산이 없다


def test_suggest_uses_most_similar_item_and_scales(db, project):
    same = S.suggest_lines(db, "AGV", 2100, 4000, 3.0, 6)
    assert same["basis"]["project_code"] == nonghyup.PROJECT_CODE and same["basis"]["item_name"] == "벌크 AGV (호퍼 3톤)"
    assert same["basis"]["is_synthetic"] is False and same["basis"]["scale"] == 1.0 and same["basis"]["similarity"] == 1.0
    by_name = {l["name"]: l for l in same["lines"]}
    assert len(same["lines"]) == 15 and by_name["FRAME PART"]["unit_price"] == 8_750_000
    assert (by_name["설계 인건비 (기구)"]["quantity"], by_name["제작 인건비"]["quantity"], by_name["조립 인건비"]["quantity"]) == (8, 20, 10)
    assert by_name["설치 인건비"]["excluded"] is True and by_name["아코스 ~설치장소"]["unit_price"] == 300_000

    # 실제 프로젝트를 빼면 가상 품목에서 가져온다
    other = S.suggest_lines(db, "AGV", 2100, 4000, 3.0, 6, exclude_project_id=project.id)
    assert other["basis"]["is_synthetic"] is True and other["lines"]


def test_suggest_scaling_rules(db):
    standard.load(db, nonghyup.standard_book())  # 후보는 농협사료 품목 3개뿐
    big = S.suggest_lines(db, "AGV", 2100, 8000, 3.0, 6)  # 벌크 AGV의 면적 두 배
    assert big["basis"]["item_name"] == "벌크 AGV (호퍼 3톤)" and big["basis"]["scale"] == 2.0
    by_name = {l["name"]: l for l in big["lines"]}
    assert by_name["FRAME PART"]["unit_price"] == round(8_750_000 * 2**0.7 / 10_000) * 10_000 == 14_210_000
    assert by_name["FRAME PART"]["spec"] == "2100W×8000L" and by_name["DUST COLLECTOR"]["spec"] == "집진기"
    assert by_name["설계 인건비 (기구)"]["quantity"] == 8  # 설계 공수는 그대로
    assert by_name["제작 인건비"]["quantity"] == 24.5 and by_name["조립 인건비"]["quantity"] == 12.5  # × 2^0.3, 0.5 단위
    assert by_name["아코스 ~설치장소"]["unit_price"] == 300_000

    huge = S.suggest_lines(db, "AGV", 2100, 40000, 3.0, 6)
    assert huge["basis"]["scale"] == 2.0  # 보정 배율은 0.5~2.0으로 자른다
    no_size = S.suggest_lines(db, "AGV", None, None, 3.0, 6)
    assert no_size["basis"]["scale"] == 1.0 and {l["name"]: l for l in no_size["lines"]}["FRAME PART"]["unit_price"] == 8_750_000


def test_same_size_item_is_copied_without_rounding(db):
    """크기가 같은 품목은 금액을 한 푼도 바꾸지 않는다. (검증 때 찾은 결함: 1,007,143원이 1,010,000원이 되어 견적금액이 6,400원 어긋났다)"""
    from app.core.quote_calc import Item, Line, QuoteParams, calc_quote

    standard.load(db, nonghyup.standard_book())
    items = []
    for original, (w, l, t) in zip(nonghyup.items(), nonghyup.DIMS):
        s = S.suggest_lines(db, "AGV", w, l, t, original.quantity)
        assert s["basis"]["item_name"] == original.name and s["basis"]["scale"] == 1.0
        items.append(Item(original.name, original.quantity, [Line(x["category"], x["name"], x["quantity"], x["unit_price"], excluded=x["excluded"]) for x in s["lines"]]))
    assert {x["name"]: x for x in S.suggest_lines(db, "AGV", 1170, 2000, 0.1, 2)["lines"]}["DUST COLLECTOR"]["unit_price"] == 1_007_143
    assert calc_quote(items, QuoteParams()).total_amount == 460_000_000


def test_suggest_returns_empty_when_no_candidate(db):
    standard.load(db, nonghyup.standard_book())
    assert S.suggest_lines(db, "Lifter", 2000, 2000, 1.0, 2) == {"lines": [], "basis": None}
