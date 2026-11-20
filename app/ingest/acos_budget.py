"""아코스 실행 품의 엑셀의 '총괄장' 시트를 읽는다. 배치 설명은 docs/설계/01-데이터.md.

구분 이름은 B~D열(대·중·세부), 금액은 '실행예산(1+2)'의 원화 열에 값이 있으면 그것,
없으면 '최초목표예산'의 원화 열을 쓴다.
"""

from io import BytesIO

from sqlalchemy.orm import Session

from app.db.models import Budget, Project

SHEET = "총괄장"
FIELDS = {
    "수주가": "contract_amount", "재료비": "material_total", "노무비": "labor_total", "직접경비": "expense_total",
    "설계비": "design_cost", "제조직접비계": "direct_cost_total", "제조간접비": "indirect_cost",
    "일반관리비": "admin_cost", "총원가": "total_cost",
}
LAST_ROW = "경상이익"


def _key(v) -> str:
    return "".join(str(v).split()) if v not in (None, "") else ""


def _rows(source) -> list[list]:
    data = source if isinstance(source, (bytes, bytearray)) else source.read() if hasattr(source, "read") else open(source, "rb").read()
    if data[:4] == b"PK\x03\x04":
        from openpyxl import load_workbook

        wb = load_workbook(BytesIO(data), data_only=True)
        if SHEET not in wb.sheetnames:
            raise ValueError(f"'{SHEET}' 시트가 없습니다")
        return [list(r) for r in wb[SHEET].iter_rows(values_only=True)]
    import xlrd

    wb = xlrd.open_workbook(file_contents=data)
    if SHEET not in wb.sheet_names():
        raise ValueError(f"'{SHEET}' 시트가 없습니다")
    ws = wb.sheet_by_name(SHEET)
    return [ws.row_values(i) for i in range(ws.nrows)]


def _amount(v):
    return round(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def read_budget(source) -> dict:
    rows = _rows(source)
    target_col = actual_col = None
    for row in rows:
        keys = [_key(v) for v in row]
        if "최초목표예산(1)" in keys:
            target_col = keys.index("최초목표예산(1)") + 3  # 고유화폐 2칸, 환율 1칸 뒤가 원화
            if "실행예산(1+2)" in keys:
                actual_col = keys.index("실행예산(1+2)") + 2
            break
    if target_col is None:
        raise ValueError("'최초 목표 예산 (1)' 열을 찾지 못했습니다. 실행 품의 총괄장 양식이 맞는지 확인하세요")

    out: dict = {"title": next((str(v).strip() for v in rows[0] if v not in (None, "")), None), "detail": []}
    group = None
    for row in rows:
        level, label = next(((i, _key(row[i])) for i in (1, 2, 3) if i < len(row) and _key(row[i])), (None, ""))
        if not label or label in ("구분", "%"):
            continue
        get = lambda c: _amount(row[c]) if c is not None and c < len(row) else None  # noqa: E731
        actual = get(actual_col)
        amount = actual if actual else get(target_col)
        note = str(row[-1]).strip() if row and isinstance(row[-1], str) and row[-1].strip() else None
        if label in FIELDS:
            out[FIELDS[label]] = amount
        if level == 2:
            group = label
        if level in (2, 3) and amount is not None:
            out["detail"].append({"group": group, "name": label, "level": level, "amount": amount, "note": note})
        if label == LAST_ROW:
            break
    return out


def load_budget(session: Session, project: Project, source) -> Budget:
    data = read_budget(source)
    if project.budget is not None:
        session.delete(project.budget)
        session.flush()
    project.budget = Budget(
        **{f: data.get(f) for f in FIELDS.values()}, detail=data["detail"], is_synthetic=project.is_synthetic
    )
    session.flush()
    return project.budget
