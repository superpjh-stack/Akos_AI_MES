import copy
from datetime import date
from io import BytesIO

import pytest
from openpyxl import load_workbook
from sqlalchemy import func, select

from app.db.models import BomLine, Project
from app.ingest import standard
from app.ingest.standard import EXAMPLE, IngestError, build_template, load, parse, write_book
from tests import nonghyup


def book(**changes):
    data = copy.deepcopy(EXAMPLE)
    for sheet, rows in changes.items():
        data[sheet] = rows
    return write_book(data)


def messages(issues):
    return [(i.sheet, i.row, i.column, i.message) for i in issues]


def test_template_has_all_sheets_and_marks_required():
    wb = load_workbook(BytesIO(build_template()))
    assert wb.sheetnames == list(standard.SHEETS)
    assert wb["프로젝트"]["A1"].value == "프로젝트ID*" and wb["프로젝트"]["E1"].value == "설치국가"


def test_example_loads_without_issues(db):
    result = load(db, build_template())
    assert result.loaded and not result.warnings
    p = db.scalar(select(Project).where(Project.project_code == "EX-0001"))
    assert p.status == "done" and p.is_synthetic is False
    assert p.quotes[0].status == "confirmed" and p.quotes[0].total_amount == 65_520_000
    assert [l.amount for l in p.quotes[0].lines] == [3_000_000, 900_000, 1_250_000, 690_000, 0, 10_000]
    assert p.quotes[0].lines[4].excluded and p.quotes[0].lines[1].labor_kind == "design"
    assert p.settlement.actual_days == (date(2025, 7, 8) - date(2025, 3, 3)).days
    assert p.budget.direct_cost_total == 46_000_000
    assert p.bom_lines[0].item_id == p.items[0].id and p.bom_lines[0].total_quantity == 20


def test_dry_run_inserts_nothing(db):
    assert load(db, build_template(), dry_run=True).loaded is False
    assert db.scalar(select(func.count()).select_from(Project)) == 0


def test_errors_name_sheet_row_column_and_nothing_is_loaded(db):
    data = copy.deepcopy(EXAMPLE)
    data["프로젝트"][0]["industry"] = "조선"
    data["품목"][0]["quantity"] = None
    data["견적내역"][0]["item_seq"] = 9
    data["견적"][0]["quote_date"] = "작년"
    with pytest.raises(IngestError) as e:
        load(db, write_book(data))
    found = messages(e.value.result.errors)
    assert ("품목", 2, "대수", "필수 값이 비었습니다") in found
    assert ("견적내역", 2, "품목순번", "품목 시트에 없는 순번입니다: 9") in found
    assert any(s == "프로젝트" and c == "산업군" and "조선" in m for s, _, c, m in found)
    assert any(s == "견적" and c == "견적일" and "날짜" in m for s, _, c, m in found)
    assert db.scalar(select(func.count()).select_from(Project)) == 0


def test_unknown_project_reference_and_missing_sheet():
    data = copy.deepcopy(EXAMPLE)
    data["정산"][0]["project_code"] = "NOPE"
    _, result = parse(write_book(data))
    assert ("정산", 2, "프로젝트ID", "프로젝트 시트에 없는 ID입니다: NOPE") in messages(result.errors)

    wb = load_workbook(BytesIO(build_template()))
    del wb["견적내역"]
    buf = BytesIO()
    wb.save(buf)
    _, result = parse(buf.getvalue())
    assert ("견적내역", None, None, "시트가 없습니다") in messages(result.errors)


def test_synthetic_prefix_rejected():
    data = copy.deepcopy(EXAMPLE)
    for rows in data.values():
        for r in rows:
            r["project_code"] = "SYN-0001"
    _, result = parse(write_book(data))
    assert any("가상 프로젝트 전용" in i.message for i in result.errors)


def test_amount_mismatch_and_missing_settlement_are_warnings(db):
    data = copy.deepcopy(EXAMPLE)
    data["견적"][0]["total_amount"] = 65_000_000
    data["정산"] = []
    result = load(db, write_book(data))
    assert result.loaded and len(result.warnings) == 2
    assert "계산한 금액(65,520,000)" in result.warnings[1].message
    assert db.scalar(select(Project)).quotes[0].total_amount == 65_000_000


def test_existing_project_needs_overwrite(db):
    load(db, build_template())
    with pytest.raises(IngestError) as e:
        load(db, build_template())
    assert "이미 있는 프로젝트" in e.value.result.errors[0].message
    load(db, build_template(), overwrite=True)
    assert db.scalar(select(func.count()).select_from(Project)) == 1
    assert db.scalar(select(func.count()).select_from(BomLine)) == 1


def test_not_an_excel_file():
    _, result = parse(b"hello")
    assert "열 수 없습니다" in result.errors[0].message


def nonghyup_book():
    """농협사료 견적서를 표준 양식 행으로 옮긴 것."""
    code = "RBTS-PN-26-003"
    dims = [(2100, 4000, 3.0), (1546, 2900, 1.5), (1170, 2000, 0.1)]
    items, lines = [], []
    for seq, (item, (w, l, t)) in enumerate(zip(nonghyup.items(), dims), start=1):
        items.append(dict(project_code=code, seq=seq, name=item.name, equipment_type="AGV", width_mm=w, length_mm=l, payload_ton=t, quantity=item.quantity))
        for n, line in enumerate(item.lines, start=1):
            lines.append(dict(project_code=code, item_seq=seq, category=line.category, seq=n, name=line.name, spec=line.spec,
                              unit=line.unit, quantity=line.quantity, unit_price=line.unit_price, excluded=line.excluded, labor_kind=line.labor_kind))
    return write_book({
        "프로젝트": [dict(project_code=code, name="농협 사료 AGV", customer="러셀로보틱스", industry="사료/물류", install_overseas=False,
                      install_included=False, electrical_included=False, free_issue=True, order_date=date(2026, 6, 22), requested_days=200, status="active")],
        "품목": items,
        "견적": [dict(project_code=code, quote_date=date(2026, 6, 17), total_amount=460_000_000, delivery_days=200)],
        "견적내역": lines,
    })


def test_nonghyup_quote_loads_and_matches(db):
    result = load(db, nonghyup_book())
    assert result.loaded and not result.warnings  # 계산 금액이 460,000,000과 같다
    p = db.scalar(select(Project).where(Project.project_code == "RBTS-PN-26-003"))
    assert [i.quantity for i in p.items] == [6, 4, 2] and len(p.quotes[0].lines) == 45  # 품목당 재료 6 + 인건비 7 + 운송 2
    assert p.settlement is None and p.status == "active"
