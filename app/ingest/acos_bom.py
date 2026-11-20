"""아코스 구매BOM 엑셀(예: 농협사료 통합 구매BOM)을 원본 배치 그대로 읽는다.

시트마다: 3행에 프로젝트 번호와 총 제작 수량, 첫 칸이 NO로 시작하는 행이 열 제목, 그 아래가 자료.
품명이 빈 행(NO만 있는 줄)은 버린다. 배치 설명은 docs/설계/01-데이터.md.
"""

from dataclasses import dataclass, field
from io import BytesIO

from openpyxl import load_workbook
from sqlalchemy.orm import Session

from app.db.models import BomLine, Project

COLUMNS = {
    "NO.": "line_no", "메이커": "maker", "구매처": "vendor", "구분": "kind", "구분상세": "kind_detail",
    "품명": "name", "규격/도번": "drawing_no", "상세규격": "spec", "MAT'L": "material", "수량": "quantity",
    "단위": "unit", "합계": "total_quantity", "단가": "unit_price", "계": "amount", "비고": "note",
}
MAX_BLANK_RUN = 300  # 이만큼 빈 행이 이어지면 시트 끝으로 본다 (원본은 서식만 있는 행이 100만 개다)


@dataclass
class BomSheet:
    name: str
    project_code: str | None = None
    build_quantity: int | None = None
    rows: list[dict] = field(default_factory=list)


def _key(v) -> str:
    return "".join(str(v).split()) if v is not None else ""


def _num(v):
    if v is None or v == "":
        return None
    try:
        return float(str(v).replace(",", ""))
    except ValueError:
        return None


def _text(v):
    if v is None:
        return None
    if isinstance(v, float) and v == int(v):
        v = int(v)
    s = str(v).strip()
    return s or None


def read_bom(source) -> list[BomSheet]:
    data = source if isinstance(source, (bytes, bytearray)) else source.read() if hasattr(source, "read") else open(source, "rb").read()
    wb = load_workbook(BytesIO(data), data_only=True, read_only=True)
    sheets = []
    for ws in wb.worksheets:
        sheet = BomSheet(ws.title)
        index: dict[str, int] = {}
        blank_run = 0
        for values in ws.iter_rows(values_only=True):
            if all(v is None or v == "" for v in values):
                blank_run += 1
                if blank_run > MAX_BLANK_RUN:
                    break
                continue
            blank_run = 0
            if not index:
                keys = [_key(v) for v in values]
                if keys and keys[0].upper().startswith("NO"):
                    for i, k in enumerate(keys):
                        if k in COLUMNS and COLUMNS[k] not in index:
                            index[COLUMNS[k]] = i
                    continue
                if "총제작수량" in keys:
                    i = keys.index("총제작수량")
                    qty = _num(values[i + 1]) if i + 1 < len(values) else None
                    sheet.build_quantity = int(qty) if qty is not None else None
                    sheet.project_code = _text(values[0])
                continue
            get = lambda f: values[index[f]] if f in index and index[f] < len(values) else None  # noqa: E731
            name = _text(get("name"))
            if not name:
                continue
            note = _text(get("note"))
            # 원본은 '사급'을 비고가 아니라 단가 칸에 적기도 한다. 행 어디에 있든 사급으로 본다.
            marks = [v.strip() for v in values if isinstance(v, str) and "사급" in v]
            for mark in marks:
                if not note or mark not in note:
                    note = f"{note} / {mark}" if note else mark
            price, amount = _num(get("unit_price")), _num(get("amount"))
            sheet.rows.append({
                "line_no": _text(get("line_no")), "maker": _text(get("maker")), "vendor": _text(get("vendor")),
                "kind": _text(get("kind")), "kind_detail": _text(get("kind_detail")), "name": name,
                "drawing_no": _text(get("drawing_no")), "spec": _text(get("spec")), "material": _text(get("material")),
                "quantity": _num(get("quantity")), "unit": _text(get("unit")), "total_quantity": _num(get("total_quantity")),
                "unit_price": None if price is None else round(price), "amount": None if amount is None else round(amount),
                "free_issue": bool(marks), "note": note,
            })
        if index:
            sheets.append(sheet)
    wb.close()
    return sheets


def load_bom(session: Session, project: Project, source, sheet_map: dict[str, int | None]) -> dict[str, int]:
    """sheet_map(시트 이름 → 품목 순번)에 있는 시트만 넣는다. 그 프로젝트의 기존 BOM은 지운다."""
    sheets = {s.name: s for s in read_bom(source)}
    unknown = set(sheet_map) - set(sheets)
    if unknown:
        raise ValueError(f"파일에 없는 시트입니다: {', '.join(sorted(unknown))}")
    items = {i.seq: i for i in project.items}
    bad = {seq for seq in sheet_map.values() if seq is not None and seq not in items}
    if bad:
        raise ValueError(f"없는 품목 순번입니다: {sorted(bad)}")
    project.bom_lines.clear()
    session.flush()
    counts = {}
    for name, seq in sheet_map.items():
        for row in sheets[name].rows:
            project.bom_lines.append(BomLine(**row, sheet=name, item=items.get(seq), is_synthetic=project.is_synthetic))
        counts[name] = len(sheets[name].rows)
    session.flush()
    return counts
