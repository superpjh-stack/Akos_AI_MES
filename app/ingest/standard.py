"""표준 적재 양식(엑셀). 양식 구성과 검증 규칙은 docs/설계/01-데이터.md에 있다.

과거 프로젝트를 이 양식 한 파일에 여러 건 담아 올린다. 오류가 하나라도 있으면 아무것도 넣지 않는다.
"""

from dataclasses import dataclass, field
from datetime import date, datetime
from io import BytesIO

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import config
from app.core.quote_calc import Item, Line, QuoteParams, calc_quote
from app.db.models import BomLine, Budget, Project, ProjectItem, Quote, QuoteLine, Settlement

IMPORTED_CONFIRMED_BY = "일괄 적재"

STATUS = {"견적": "quote", "진행": "active", "완료": "done"}
CATEGORY = {"재료": "material", "인건비": "labor", "운송": "transport", "장비": "equipment"}
LABOR_KIND = {
    "설계": "design", "제작": "fabrication", "조립": "assembly", "설치": "install",
    "시운전": "commissioning", "안정화": "stabilization", "출장": "travel",
}

# (열 제목, 필드, 필수, 형)
SHEETS: dict[str, list[tuple[str, str, bool, str]]] = {
    "프로젝트": [
        ("프로젝트ID", "project_code", True, "str"), ("공사명", "name", True, "str"),
        ("고객사", "customer", True, "str"), ("산업군", "industry", True, "industry"),
        ("설치국가", "install_country", False, "str"), ("해외설치", "install_overseas", False, "yn"),
        ("설치거리km", "install_distance_km", False, "int"), ("설치포함", "install_included", False, "yn"),
        ("전장제어포함", "electrical_included", False, "yn"), ("사급품", "free_issue", False, "yn"),
        ("수주일", "order_date", False, "date"), ("요청납기일수", "requested_days", False, "int"),
        ("상태", "status", True, "status"), ("고객사클레임건수", "customer_claims", False, "int"),
    ],
    "품목": [
        ("프로젝트ID", "project_code", True, "str"), ("순번", "seq", True, "int"),
        ("품목명", "name", True, "str"), ("설비유형", "equipment_type", True, "equipment"),
        ("폭mm", "width_mm", False, "int"), ("길이mm", "length_mm", False, "int"),
        ("적재중량톤", "payload_ton", False, "float"), ("대수", "quantity", True, "int"),
    ],
    "견적": [
        ("프로젝트ID", "project_code", True, "str"), ("견적번호", "quote_no", False, "str"),
        ("견적일", "quote_date", True, "date"), ("기업이윤율", "profit_rate", False, "float"),
        ("공과잡비율", "overhead_rate", False, "float"), ("안전관리비적용", "safety_applied", False, "yn"),
        ("NEGO금액", "nego_amount", False, "int"), ("견적금액", "total_amount", True, "int"),
        ("납품기한일수", "delivery_days", False, "int"), ("특기사항", "remarks", False, "str"),
    ],
    "견적내역": [
        ("프로젝트ID", "project_code", True, "str"), ("품목순번", "item_seq", True, "int"),
        ("구분", "category", True, "category"), ("순번", "seq", True, "int"),
        ("품명", "name", True, "str"), ("규격", "spec", False, "str"), ("단위", "unit", False, "str"),
        ("수량", "quantity", False, "float"), ("단가", "unit_price", False, "int"),
        ("견적제외", "excluded", False, "yn"), ("인건비종류", "labor_kind", False, "labor_kind"),
    ],
    "실행예산": [
        ("프로젝트ID", "project_code", True, "str"), ("수주가", "contract_amount", False, "int"),
        ("재료비", "material_total", False, "int"), ("노무비", "labor_total", False, "int"),
        ("직접경비", "expense_total", False, "int"), ("설계비", "design_cost", False, "int"),
        ("제조간접비", "indirect_cost", False, "int"), ("일반관리비", "admin_cost", False, "int"),
    ],
    "정산": [
        ("프로젝트ID", "project_code", True, "str"), ("재료비", "material_cost", False, "int"),
        ("노무비", "labor_cost", False, "int"), ("직접경비", "expense_cost", False, "int"),
        ("설계비", "design_cost", False, "int"), ("정산원가", "actual_cost", True, "int"),
        ("납품일", "delivered_date", True, "date"), ("설계MD", "actual_md_design", False, "float"),
        ("제작MD", "actual_md_fabrication", False, "float"), ("조립MD", "actual_md_assembly", False, "float"),
    ],
    "BOM": [
        ("프로젝트ID", "project_code", True, "str"), ("품목순번", "item_seq", False, "int"),
        ("메이커", "maker", False, "str"), ("구매처", "vendor", False, "str"), ("구분", "kind", False, "str"),
        ("품명", "name", True, "str"), ("규격도번", "drawing_no", False, "str"), ("상세규격", "spec", False, "str"),
        ("수량", "quantity", False, "float"), ("단위", "unit", False, "str"), ("단가", "unit_price", False, "int"),
        ("사급", "free_issue", False, "yn"), ("리드타임일", "lead_time_days", False, "int"),
        ("수입", "imported", False, "yn"), ("비고", "note", False, "str"),
    ],
}
REQUIRED_SHEETS = ("프로젝트", "품목", "견적", "견적내역")


@dataclass
class Issue:
    sheet: str
    row: int | None
    column: str | None
    message: str

    def as_dict(self) -> dict:
        return {"sheet": self.sheet, "row": self.row, "column": self.column, "message": self.message}


@dataclass
class IngestResult:
    project_codes: list[str] = field(default_factory=list)
    errors: list[Issue] = field(default_factory=list)
    warnings: list[Issue] = field(default_factory=list)
    loaded: bool = False

    @property
    def ok(self) -> bool:
        return not self.errors


class IngestError(Exception):
    def __init__(self, result: IngestResult):
        super().__init__(f"적재 파일에 오류가 {len(result.errors)}건 있습니다.")
        self.result = result


# ── 값 변환 ──────────────────────────────────────────────────────────
def _blank(v) -> bool:
    return v is None or (isinstance(v, str) and not v.strip())


def _convert(value, kind: str):
    """값을 형에 맞게 바꾼다. 못 바꾸면 ValueError(이유)."""
    if kind == "str":
        return str(value).strip()
    if kind in ("int", "float"):
        try:
            number = float(str(value).replace(",", "")) if isinstance(value, str) else float(value)
        except (TypeError, ValueError):
            raise ValueError("숫자가 아닙니다") from None
        if kind == "int":
            if number != int(number):
                raise ValueError("정수가 아닙니다")
            return int(number)
        return number
    if kind == "date":
        if isinstance(value, datetime):
            return value.date()
        if isinstance(value, date):
            return value
        for fmt in ("%Y-%m-%d", "%Y.%m.%d", "%Y/%m/%d", "%Y%m%d"):
            try:
                return datetime.strptime(str(value).strip(), fmt).date()
            except ValueError:
                continue
        raise ValueError("날짜가 아닙니다 (예: 2026-06-17)")
    if kind == "yn":
        text = str(value).strip().upper()
        if text in ("Y", "YES", "O", "예", "TRUE", "1"):
            return True
        if text in ("N", "NO", "X", "아니오", "FALSE", "0"):
            return False
        raise ValueError("Y 또는 N이어야 합니다")
    choices = {
        "status": STATUS, "category": CATEGORY, "labor_kind": LABOR_KIND,
        "industry": {v: v for v in config.INDUSTRIES}, "equipment": {v: v for v in config.EQUIPMENT_TYPES},
    }[kind]
    text = str(value).strip()
    if text not in choices:
        raise ValueError(f"목록에 없는 값입니다: {text!r} (가능: {', '.join(choices)})")
    return choices[text]


def _read_sheet(ws, spec, issues: list[Issue]) -> list[dict]:
    header = [str(c).strip().rstrip("*").strip() if c is not None else "" for c in next(ws.iter_rows(min_row=1, max_row=1, values_only=True), ())]
    index = {}
    for title, _, required, _ in spec:
        if title in header:
            index[title] = header.index(title)
        elif required:
            issues.append(Issue(ws.title, 1, title, "필수 열이 없습니다"))
    rows = []
    for row_no, values in enumerate(ws.iter_rows(min_row=2, values_only=True), start=2):
        if all(_blank(v) for v in values):
            continue
        record = {"_row": row_no}
        for title, name, required, kind in spec:
            raw = values[index[title]] if title in index and index[title] < len(values) else None
            if _blank(raw):
                if required:
                    issues.append(Issue(ws.title, row_no, title, "필수 값이 비었습니다"))
                record[name] = None
                continue
            try:
                record[name] = _convert(raw, kind)
            except ValueError as e:
                issues.append(Issue(ws.title, row_no, title, str(e)))
                record[name] = None
        rows.append(record)
    return rows


# ── 읽기와 검증 ──────────────────────────────────────────────────────
def parse(source) -> tuple[dict[str, list[dict]], IngestResult]:
    """파일을 읽어 시트별 행과 검증 결과를 돌려준다. DB는 건드리지 않는다."""
    result = IngestResult()
    data = source if isinstance(source, (bytes, bytearray)) else source.read() if hasattr(source, "read") else open(source, "rb").read()
    try:
        wb = load_workbook(BytesIO(data), data_only=True)
    except Exception:
        result.errors.append(Issue("-", None, None, "엑셀 파일(.xlsx)을 열 수 없습니다"))
        return {}, result

    book: dict[str, list[dict]] = {}
    for sheet, spec in SHEETS.items():
        if sheet not in wb.sheetnames:
            if sheet in REQUIRED_SHEETS:
                result.errors.append(Issue(sheet, None, None, "시트가 없습니다"))
            book[sheet] = []
            continue
        book[sheet] = _read_sheet(wb[sheet], spec, result.errors)

    projects = {}
    for r in book["프로젝트"]:
        code = r["project_code"]
        if not code:
            continue
        if code.upper().startswith("SYN-"):
            result.errors.append(Issue("프로젝트", r["_row"], "프로젝트ID", "SYN-으로 시작하는 ID는 가상 프로젝트 전용입니다"))
        if code in projects:
            result.errors.append(Issue("프로젝트", r["_row"], "프로젝트ID", f"같은 프로젝트ID가 두 번 나옵니다: {code}"))
        projects[code] = r

    for sheet in SHEETS:
        if sheet == "프로젝트":
            continue
        for r in book[sheet]:
            if r["project_code"] and r["project_code"] not in projects:
                result.errors.append(Issue(sheet, r["_row"], "프로젝트ID", f"프로젝트 시트에 없는 ID입니다: {r['project_code']}"))

    item_seqs: dict[str, set] = {}
    for r in book["품목"]:
        seqs = item_seqs.setdefault(r["project_code"], set())
        if r["seq"] in seqs:
            result.errors.append(Issue("품목", r["_row"], "순번", "같은 프로젝트에 같은 순번이 두 번 나옵니다"))
        seqs.add(r["seq"])
    for sheet in ("견적내역", "BOM"):
        for r in book[sheet]:
            seq = r.get("item_seq")
            if seq is not None and seq not in item_seqs.get(r["project_code"], set()):
                result.errors.append(Issue(sheet, r["_row"], "품목순번", f"품목 시트에 없는 순번입니다: {seq}"))

    for sheet in ("견적", "실행예산", "정산"):
        seen = set()
        for r in book[sheet]:
            if r["project_code"] in seen:
                result.errors.append(Issue(sheet, r["_row"], "프로젝트ID", "이 시트에는 프로젝트당 한 줄만 넣을 수 있습니다"))
            seen.add(r["project_code"])

    quoted = {r["project_code"] for r in book["견적"]}
    settled = {r["project_code"] for r in book["정산"]}
    for code, r in projects.items():
        if code not in item_seqs:
            result.errors.append(Issue("프로젝트", r["_row"], "프로젝트ID", "품목 시트에 이 프로젝트의 품목이 없습니다"))
        if code not in quoted:
            result.errors.append(Issue("프로젝트", r["_row"], "프로젝트ID", "견적 시트에 이 프로젝트의 견적이 없습니다"))
        if r["status"] == "done" and code not in settled:
            result.warnings.append(Issue("프로젝트", r["_row"], "상태", "완료 프로젝트인데 정산이 없습니다. 학습에 쓰이지 않습니다"))
    for r in book["정산"]:
        p = projects.get(r["project_code"])
        if p and r["delivered_date"] and p["order_date"] and r["delivered_date"] < p["order_date"]:
            result.errors.append(Issue("정산", r["_row"], "납품일", "납품일이 수주일보다 앞섭니다"))
        if p and r["delivered_date"] and not p["order_date"]:
            result.warnings.append(Issue("정산", r["_row"], "납품일", "수주일이 없어 실제 소요일수를 계산할 수 없습니다. 학습에 쓰이지 않습니다"))

    if not result.errors:
        for q in book["견적"]:
            calculated = _calc(book, q).total_amount
            if q["total_amount"] is not None and calculated != q["total_amount"]:
                result.warnings.append(Issue(
                    "견적", q["_row"], "견적금액",
                    f"견적내역으로 계산한 금액({calculated:,})과 다릅니다({q['total_amount']:,}). 적어 주신 금액을 씁니다",
                ))
    result.project_codes = list(projects)
    return book, result


def _params(q: dict) -> QuoteParams:
    d = config.DEFAULTS
    return QuoteParams(
        profit_rate=d.profit_rate if q["profit_rate"] is None else q["profit_rate"],
        overhead_rate=d.overhead_rate if q["overhead_rate"] is None else q["overhead_rate"],
        safety_applied=bool(q["safety_applied"]),
        nego_amount=q["nego_amount"] or 0,
    )


def _calc(book, q: dict):
    code = q["project_code"]
    items = []
    for it in sorted((r for r in book["품목"] if r["project_code"] == code), key=lambda r: r["seq"] or 0):
        lines = [
            Line(l["category"], l["name"], l["quantity"] or 0, l["unit_price"] or 0, excluded=bool(l["excluded"]))
            for l in book["견적내역"]
            if l["project_code"] == code and l["item_seq"] == it["seq"]
        ]
        items.append(Item(it["name"], it["quantity"] or 0, lines))
    return calc_quote(items, _params(q))


# ── 적재 ─────────────────────────────────────────────────────────────
def load(session: Session, source, overwrite: bool = False, dry_run: bool = False) -> IngestResult:
    """검증하고 넣는다. 오류가 있으면 IngestError. dry_run이면 검증 결과만 돌려준다."""
    book, result = parse(source)
    if result.ok:
        existing = set(session.scalars(select(Project.project_code).where(Project.project_code.in_(result.project_codes))))
        if existing and not overwrite:
            for r in book["프로젝트"]:
                if r["project_code"] in existing:
                    result.errors.append(Issue("프로젝트", r["_row"], "프로젝트ID", "이미 있는 프로젝트입니다. 덮어쓰려면 덮어쓰기를 선택하세요"))
    if not result.ok:
        raise IngestError(result)
    if dry_run:
        return result

    for old in session.scalars(select(Project).where(Project.project_code.in_(result.project_codes))):
        session.delete(old)
    session.flush()

    def rows(sheet, code):
        return [r for r in book[sheet] if r["project_code"] == code]

    def pick(r, names):
        return {n: r[n] for n in names if r[n] is not None}

    for p in book["프로젝트"]:
        code = p["project_code"]
        project = Project(**pick(p, [f for _, f, _, _ in SHEETS["프로젝트"]]))
        items = {}
        for it in rows("품목", code):
            items[it["seq"]] = ProjectItem(**pick(it, ["seq", "name", "equipment_type", "width_mm", "length_mm", "payload_ton", "quantity"]))
            project.items.append(items[it["seq"]])

        q = rows("견적", code)[0]
        params = _params(q)
        quote = Quote(
            version=1, status="confirmed", quote_no=q["quote_no"], quote_date=q["quote_date"],
            profit_rate=params.profit_rate, overhead_rate=params.overhead_rate, safety_applied=params.safety_applied,
            nego_amount=params.nego_amount, total_amount=q["total_amount"], delivery_days=q["delivery_days"],
            remarks=q["remarks"], confirmed_by=IMPORTED_CONFIRMED_BY,
        )
        for l in rows("견적내역", code):
            line = Line(l["category"], l["name"], l["quantity"] or 0, l["unit_price"] or 0, excluded=bool(l["excluded"]))
            quote.lines.append(QuoteLine(
                item=items[l["item_seq"]], category=l["category"], seq=l["seq"], name=l["name"], spec=l["spec"],
                unit=l["unit"], quantity=l["quantity"] or 0, unit_price=l["unit_price"] or 0, amount=line.amount,
                excluded=bool(l["excluded"]), labor_kind=l["labor_kind"],
            ))
        project.quotes.append(quote)

        for b in rows("실행예산", code):
            parts = [b["material_total"], b["labor_total"], b["expense_total"]]
            direct = sum(v for v in parts if v is not None) if any(v is not None for v in parts) else None
            total = None if direct is None else direct + (b["indirect_cost"] or 0) + (b["admin_cost"] or 0)
            project.budget = Budget(
                **pick(b, ["contract_amount", "material_total", "labor_total", "expense_total", "design_cost", "indirect_cost", "admin_cost"]),
                direct_cost_total=direct, total_cost=total,
            )
        for s in rows("정산", code):
            days = (s["delivered_date"] - p["order_date"]).days if p["order_date"] else None
            project.settlement = Settlement(
                **pick(s, [f for _, f, _, _ in SHEETS["정산"] if f != "project_code"]), actual_days=days
            )
        for b in rows("BOM", code):
            fields = pick(b, ["maker", "vendor", "kind", "name", "drawing_no", "spec", "quantity", "unit", "unit_price", "lead_time_days", "imported", "note"])
            item = items.get(b["item_seq"])
            qty, price = b["quantity"], b["unit_price"]
            project.bom_lines.append(BomLine(
                **fields, item=item, sheet="표준양식", free_issue=bool(b["free_issue"]),
                total_quantity=None if qty is None or item is None else qty * item.quantity,
                amount=None if qty is None or price is None else round(qty * price),
            ))
        session.add(project)
    session.flush()
    result.loaded = True
    return result


# ── 양식 만들기 ──────────────────────────────────────────────────────
def write_book(data: dict[str, list[dict]]) -> bytes:
    """시트별 행(필드 이름 → 값)을 표준 양식 엑셀로 만든다."""
    reverse = {
        "status": {v: k for k, v in STATUS.items()}, "category": {v: k for k, v in CATEGORY.items()},
        "labor_kind": {v: k for k, v in LABOR_KIND.items()},
    }
    wb = Workbook()
    wb.remove(wb.active)
    for sheet, spec in SHEETS.items():
        ws = wb.create_sheet(sheet)
        ws.append([title + ("*" if required else "") for title, _, required, _ in spec])
        for cell in ws[1]:
            cell.font = Font(bold=True)
            cell.fill = PatternFill("solid", fgColor="DAEEF3")
        for row in data.get(sheet, []):
            out = []
            for _, name, _, kind in spec:
                v = row.get(name)
                if v is None:
                    out.append(None)
                elif kind == "yn":
                    out.append("Y" if v else "N")
                elif kind in reverse:
                    out.append(reverse[kind].get(v, v))
                else:
                    out.append(v)
            ws.append(out)
        for i, (title, *_rest) in enumerate(spec, start=1):
            ws.column_dimensions[ws.cell(1, i).column_letter].width = max(12, len(title) * 2 + 4)
        ws.freeze_panes = "A2"
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


EXAMPLE = {
    "프로젝트": [dict(project_code="EX-0001", name="(예시) 2차전지 Conveyor 라인", customer="예시고객", industry="2차전지",
                  install_country="KR", install_overseas=False, install_distance_km=120, install_included=False,
                  electrical_included=False, free_issue=False, order_date=date(2025, 3, 3), requested_days=120,
                  status="done", customer_claims=0)],
    "품목": [dict(project_code="EX-0001", seq=1, name="MDR Conveyor", equipment_type="Conveyor", width_mm=800,
                length_mm=3000, payload_ton=0.1, quantity=10)],
    "견적": [dict(project_code="EX-0001", quote_no="Q-EX-1", quote_date=date(2025, 2, 20), profit_rate=0.07,
                overhead_rate=0.05, safety_applied=False, nego_amount=0, total_amount=65_520_000, delivery_days=120,
                remarks="예시 행입니다. 지우고 쓰세요")],
    "견적내역": [
        dict(project_code="EX-0001", item_seq=1, category="material", seq=1, name="FRAME PART", spec="800W×3000L", unit="Set", quantity=1, unit_price=3_000_000, excluded=False),
        dict(project_code="EX-0001", item_seq=1, category="labor", seq=2, name="설계 인건비 (기구)", spec="기구", unit="M/D", quantity=3, unit_price=300_000, excluded=False, labor_kind="design"),
        dict(project_code="EX-0001", item_seq=1, category="labor", seq=3, name="제작 인건비", spec="기구", unit="M/D", quantity=5, unit_price=250_000, excluded=False, labor_kind="fabrication"),
        dict(project_code="EX-0001", item_seq=1, category="labor", seq=4, name="조립 인건비", spec="기구", unit="M/D", quantity=3, unit_price=230_000, excluded=False, labor_kind="assembly"),
        dict(project_code="EX-0001", item_seq=1, category="labor", seq=5, name="설치 인건비", spec="기구", unit="M/D", excluded=True, labor_kind="install"),
        dict(project_code="EX-0001", item_seq=1, category="transport", seq=6, name="아코스 ~설치장소", spec="5톤", unit="대", quantity=1, unit_price=10_000, excluded=False),
    ],
    "실행예산": [dict(project_code="EX-0001", contract_amount=65_520_000, material_total=29_000_000, labor_total=8_000_000, expense_total=9_000_000, design_cost=8_000_000)],
    "정산": [dict(project_code="EX-0001", material_cost=30_100_000, labor_cost=8_400_000, expense_cost=1_200_000, design_cost=8_000_000, actual_cost=47_700_000, delivered_date=date(2025, 7, 8), actual_md_design=28, actual_md_fabrication=55, actual_md_assembly=32)],
    "BOM": [dict(project_code="EX-0001", item_seq=1, maker="MISUMI", vendor="MISUMI", kind="구매", name="COUPLING", drawing_no="EX001-MA110-0100-P1", spec="SCPW46-9-14", quantity=2, unit="EA", unit_price=45_000, free_issue=False, lead_time_days=14, imported=False)],
}


def build_template(with_example: bool = True) -> bytes:
    return write_book(EXAMPLE if with_example else {})
