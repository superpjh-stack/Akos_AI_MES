"""아코스 원본 양식 읽기. 실제 파일 테스트는 data/real/에 파일이 있을 때만 돈다."""

from io import BytesIO

import pytest
from openpyxl import Workbook
from sqlalchemy import select

from app import config
from app.db.models import Project
from app.ingest import standard
from app.ingest.acos_bom import load_bom, read_bom
from app.ingest.acos_budget import load_budget, read_budget
from tests import nonghyup

BOM_FILE = config.DATA_REAL_DIR / "농협사료_구매BOM.xlsx"
BUDGET_FILE = config.DATA_REAL_DIR / "농협사료_실행품의.xls"
needs_bom = pytest.mark.skipif(not BOM_FILE.exists(), reason="data/real/농협사료_구매BOM.xlsx 없음")
needs_budget = pytest.mark.skipif(not BUDGET_FILE.exists(), reason="data/real/농협사료_실행품의.xls 없음")

HEADER = ["NO.", "프로젝트 번호", "요청 번호", "발주 번호", "메이커", "구매처", "구분", "구분 상세", "품명", "규격 / 도번",
          "상세규격", "이미지", "MAT'L", "표먼처리", "수량", "단위", "합계", "단가(외화)", "환율", "단가", "계", "비고"]


def _save(wb) -> bytes:
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


def small_bom() -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "A호기"
    ws.append([None] * 6 + ["테스트 BOM LIST"])
    ws.append(["P-1"] + [None] * 13 + ["총 제작 수량", 3, "대"])
    ws.append([None, None, None, "구매 관리"])
    ws.append(HEADER)
    ws.append([1, "P-1", None, None, "SMC", "대리점", "구매", "PUR", "CYLINDER", "P1-MA110-0100-P1", "CQ2", None, None, None, 2, "EA", 6, None, None, 15000, 90000, None])
    ws.append([2])  # NO만 있는 빈 줄
    ws.append([None, "P-1", None, None, "시중품", None, "제작", "MFG", "BRACKET", "P1-MA110-0200-01", None, None, "SS400", None, 1, "EA", 3, "사급 - 확인", None, None, None, None])
    wb.create_sheet("메모").append(["자유 메모"])
    return _save(wb)


def test_read_bom_layout():
    sheets = read_bom(small_bom())
    assert [s.name for s in sheets] == ["A호기"]  # 열 제목이 없는 시트는 건너뛴다
    s = sheets[0]
    assert (s.project_code, s.build_quantity, len(s.rows)) == ("P-1", 3, 2)
    assert s.rows[0] | {} == s.rows[0] and s.rows[0]["maker"] == "SMC" and s.rows[0]["unit_price"] == 15000
    assert s.rows[0]["quantity"] == 2 and s.rows[0]["total_quantity"] == 6 and s.rows[0]["free_issue"] is False
    assert s.rows[1]["kind"] == "제작" and s.rows[1]["free_issue"] is True and s.rows[1]["unit_price"] is None


def small_budget() -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "총괄장"
    blank = [None] * 17
    def row(**cells):
        r = list(blank)
        for k, v in cells.items():
            r[int(k[1:])] = v
        ws.append(r)
    row(c1="테스트 프로젝트")
    row(c1="구 분", c4="최 초 목 표 예 산 (1)", c8="%", c9="차  이 (2)", c12="실 행 예 산 (1+2)", c15="%", c16="비     고")
    row(c1="수  주  가", c7=1000, c14=1000)
    row(c2="재  료  비", c7=500)
    row(c3="주재료비", c7=300, c16="철자재")
    row(c3="외주제작품비", c7=200, c14=250)
    row(c2="노  무  비", c7=100)
    row(c2="직 접 경 비", c7=80)
    row(c3="설계비", c7=60)
    row(c1="제조 직접비 계", c7=680)
    row(c1="제조간접비", c7=30.4)
    row(c1="일반관리비", c7=35.6)
    row(c1="총   원   가", c7=746)
    row(c1="경 상 이 익", c7=254)
    row(c3="설계비", c7=999999)  # 경상이익 뒤는 읽지 않는다
    return _save(wb)


def test_read_budget_layout():
    b = read_budget(small_budget())
    assert b["contract_amount"] == 1000 and b["material_total"] == 500 and b["labor_total"] == 100
    assert b["expense_total"] == 80 and b["design_cost"] == 60 and b["direct_cost_total"] == 680
    assert (b["indirect_cost"], b["admin_cost"], b["total_cost"]) == (30, 36, 746)
    names = {d["name"]: d for d in b["detail"]}
    assert names["주재료비"] == {"group": "재료비", "name": "주재료비", "level": 3, "amount": 300, "note": "철자재"}
    assert names["외주제작품비"]["amount"] == 250  # 실행예산 값이 있으면 그것을 쓴다


def test_read_budget_rejects_other_sheets():
    wb = Workbook()
    with pytest.raises(ValueError, match="총괄장"):
        read_budget(_save(wb))


def _project(db) -> Project:
    standard.load(db, nonghyup.standard_book())
    return db.scalar(select(Project).where(Project.project_code == nonghyup.PROJECT_CODE))


def test_load_bom_checks_sheet_and_item(db):
    p = _project(db)
    with pytest.raises(ValueError, match="없는 시트"):
        load_bom(db, p, small_bom(), {"B호기": 1})
    with pytest.raises(ValueError, match="없는 품목 순번"):
        load_bom(db, p, small_bom(), {"A호기": 9})
    assert load_bom(db, p, small_bom(), {"A호기": 2}) == {"A호기": 2}
    assert p.bom_lines[0].item.name == "완제품 AGV"
    load_bom(db, p, small_bom(), {"A호기": None})  # 다시 올리면 바꿔 넣는다
    assert len(p.bom_lines) == 2 and p.bom_lines[0].item is None


@needs_bom
def test_real_bom_file_matches_source_counts():
    sheets = {s.name: s for s in read_bom(BOM_FILE)}
    assert list(sheets) == ["벌크이송용", "지대 이송용", "마이크로도징"]
    assert [s.build_quantity for s in sheets.values()] == [6, 4, 2]
    assert {s.project_code for s in sheets.values()} == {"RBTS-PN-26-003"}
    assert [len(s.rows) for s in sheets.values()] == [72, 51, 71]
    first = sheets["벌크이송용"].rows[0]
    assert (first["maker"], first["name"], first["drawing_no"], first["quantity"], first["total_quantity"]) == (
        "BONG SHIN", "LOAD CELL", "26003-MA110-0300-P1", 4, 24)
    issued = [r for s in sheets.values() for r in s.rows if r["free_issue"]]
    assert [r["name"] for r in issued] == ["BUMPER ASS'Y"] * 3  # 원본은 '사급'을 단가(외화) 칸에 적었다
    assert all("사급" in r["note"] for r in issued)
    assert all(r["unit_price"] is None for s in sheets.values() for r in s.rows)  # 원본에 단가가 없다


@needs_bom
@needs_budget
def test_real_files_load_into_project(db):
    p = _project(db)
    counts = load_bom(db, p, BOM_FILE, {"벌크이송용": 1, "지대 이송용": 2, "마이크로도징": 3})
    assert counts == {"벌크이송용": 72, "지대 이송용": 51, "마이크로도징": 71} and len(p.bom_lines) == 194
    b = load_budget(db, p, BUDGET_FILE)
    assert (b.contract_amount, b.material_total, b.labor_total, b.expense_total, b.design_cost) == (
        460_000_000, 264_800_000, 37_500_000, 44_000_000, 38_000_000)
    assert (b.direct_cost_total, b.indirect_cost, b.admin_cost, b.total_cost) == (
        346_300_000, 16_622_400, 17_783_198, 380_705_598)
    assert sum(d["amount"] for d in b.detail if d["level"] == 3 and d["group"] == "재료비") == 264_800_000
