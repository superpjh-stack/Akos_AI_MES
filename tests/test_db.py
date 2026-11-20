from datetime import date

import pytest
from sqlalchemy import func, inspect, select
from sqlalchemy.exc import IntegrityError

from app.db.models import Code, Project, ProjectItem, Quote, QuoteLine, Settlement

TABLES = {
    "project", "project_item", "quote", "quote_line", "budget", "bom_line", "settlement",
    "prediction", "model_version", "code", "setting", "expert_factor",
}


def _project(code="T-001"):
    p = Project(project_code=code, name="테스트", customer="고객", industry="사료/물류", requested_days=200)
    item = ProjectItem(seq=1, name="벌크 AGV", equipment_type="AGV", width_mm=2100, length_mm=4000, payload_ton=3, quantity=6)
    p.items.append(item)
    q = Quote(version=1, total_amount=460_000_000)
    q.lines.append(QuoteLine(item=item, category="material", name="FRAME PART", quantity=1, unit_price=8_750_000, amount=8_750_000))
    p.quotes.append(q)
    return p


def test_all_tables_exist(engine):
    assert TABLES <= set(inspect(engine).get_table_names())


def test_codes_seeded(db):
    assert db.scalar(select(func.count()).select_from(Code).where(Code.group == "equipment_type")) == 6


def test_project_roundtrip(db):
    db.add(_project())
    db.flush()
    db.expire_all()
    p = db.scalar(select(Project).where(Project.project_code == "T-001"))
    assert p.is_synthetic is False and p.status == "quote"
    assert p.items[0].payload_ton == 3 and p.items[0].quantity == 6
    assert p.quotes[0].lines[0].amount == 8_750_000 and p.quotes[0].profit_rate == 0.07
    assert p.quotes[0].lines[0].item.name == "벌크 AGV"


def test_project_code_is_unique(db):
    db.add(_project())
    db.flush()
    db.add(_project())
    with pytest.raises(IntegrityError):
        db.flush()


def test_delete_project_removes_children(db):
    p = _project()
    p.settlement = Settlement(actual_cost=346_300_000, delivered_date=date(2026, 12, 31), actual_days=200)
    db.add(p)
    db.flush()
    db.delete(p)
    db.flush()
    for model in (ProjectItem, Quote, QuoteLine, Settlement):
        assert db.scalar(select(func.count()).select_from(model)) == 0


def test_rollback_between_tests(db):
    assert db.scalar(select(func.count()).select_from(Project)) == 0
