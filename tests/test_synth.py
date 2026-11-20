import statistics
from datetime import date

import pytest
from sqlalchemy import func, select

from app.core.quote_calc import Item, Line, QuoteParams, calc_quote
from app.db.models import BomLine, Project, QuoteLine, Settlement
from app.ingest import standard
from app.synth.generate import LAST_DELIVERY, count_synthetic, generate, load_synthetic
from tests import nonghyup


@pytest.fixture(scope="module")
def projects():
    return generate()


def _recalc(project):
    quote = project.quotes[0]
    items = [
        Item(i.name, i.quantity, [Line(l.category, l.name, l.quantity, l.unit_price, excluded=l.excluded) for l in quote.lines if l.item is i])
        for i in project.items
    ]
    return calc_quote(items, QuoteParams(nego_amount=quote.nego_amount))


def test_count_codes_and_flags(projects):
    assert len(projects) == 300
    codes = [p.project_code for p, _ in projects]
    assert codes[0] == "SYN-0001" and codes[-1] == "SYN-0300" and len(set(codes)) == 300
    for p, _ in projects:
        assert p.is_synthetic and p.quotes[0].is_synthetic and p.settlement.is_synthetic and p.budget.is_synthetic
        assert all(i.is_synthetic for i in p.items) and all(l.is_synthetic for l in p.quotes[0].lines)
        assert p.name.startswith("가상 ") and p.customer.startswith("가상고객") and p.status == "done"


def test_quote_amount_equals_engine(projects):
    for p, _ in projects:
        assert p.quotes[0].total_amount == _recalc(p).total_amount


def test_cost_ratio_and_dates(projects):
    ratios = [p.settlement.actual_cost / _recalc(p).formula_cost for p, _ in projects]
    assert 0.75 <= statistics.median(ratios) <= 0.95
    for p, _ in projects:
        s = p.settlement
        assert p.order_date < s.delivered_date <= LAST_DELIVERY
        assert s.actual_days == (s.delivered_date - p.order_date).days >= 20
        assert s.actual_cost == s.material_cost + s.labor_cost + s.expense_cost + s.design_cost
        assert p.quotes[0].quote_date < p.order_date
    assert min(p.order_date for p, _ in projects) >= date(2018, 1, 1)


def test_bom_share_and_lead_time(projects):
    with_bom = [(p, t) for p, t in projects if p.bom_lines]
    assert 0.30 <= len(with_bom) / 300 <= 0.50  # 확률 40%로 300번 뽑으면 표준편차가 2.8%p다
    for p, t in with_bom:
        assert t.has_bom and max(b.lead_time_days for b in p.bom_lines) == t.max_lead_time
        assert all(b.is_synthetic for b in p.bom_lines)
        assert {b.kind for b in p.bom_lines} <= {"구매", "제작"}


def test_variety(projects):
    assert {p.industry for p, _ in projects} == {"자동차", "2차전지", "FPD/반도체", "사료/물류"}
    assert {i.equipment_type for p, _ in projects for i in p.items} == {"Conveyor", "Lifter", "Diverter", "AGV", "Manual Port"}
    assert 0.05 < sum(t.delayed for _, t in projects) / 300 < 0.20
    assert 0.3 < sum(p.quotes[0].nego_amount > 0 for p, _ in projects) / 300 < 0.5


def test_same_seed_same_result(projects):
    again = generate()
    key = lambda pairs: [(p.project_code, p.quotes[0].total_amount, p.settlement.actual_cost, p.settlement.actual_days, len(p.bom_lines)) for p, _ in pairs]  # noqa: E731
    assert key(projects) == key(again)
    assert key(generate(seed=1, count=20)) != key(projects)[:20]


def test_load_keeps_real_projects(db):
    standard.load(db, nonghyup.standard_book())
    assert load_synthetic(db, count=40) == 40
    assert count_synthetic(db) == 40
    assert db.scalar(select(func.count()).select_from(Project)) == 41
    assert db.scalar(select(func.count()).select_from(Settlement).where(Settlement.is_synthetic)) == 40
    with pytest.raises(ValueError, match="이미 40건"):
        load_synthetic(db, count=40)
    load_synthetic(db, replace=True, count=25)
    assert count_synthetic(db) == 25
    real = db.scalar(select(Project).where(Project.project_code == nonghyup.PROJECT_CODE))
    assert real is not None and len(real.quotes[0].lines) == 45
    assert db.scalar(select(func.count()).select_from(QuoteLine).where(~QuoteLine.is_synthetic)) == 45
    assert db.scalar(select(func.count()).select_from(BomLine).where(~BomLine.is_synthetic)) == 0
