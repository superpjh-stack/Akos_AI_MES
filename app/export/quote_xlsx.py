"""견적서 엑셀 출력. 구성은 docs/설계/05-견적서양식.md (농협사료 AGV 견적서 PDF 기준).

금액 칸에는 계산식이 아니라 값을 쓴다. 확정한 숫자가 파일을 열 때 바뀌지 않게 하기 위해서다.
고객 제출용에는 예측·마진·유사 프로젝트가 들어가지 않는다. 그 정보는 사내용 파일의 리포트 시트에만 있다.
"""

from datetime import date, datetime
from io import BytesIO

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from sqlalchemy.orm import Session

from app.db.models import Quote
from app.services import quotes as Q
from app.services.settings_store import get_company

MONEY = '#,##0;-#,##0;"-"'
FILL = PatternFill("solid", fgColor="CCFFFF")
HEAD = PatternFill("solid", fgColor="DAEEF3")
THIN = Side(style="thin")
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)
LEFT = Alignment(horizontal="left", vertical="center", wrap_text=True)
RIGHT = Alignment(horizontal="right", vertical="center")
RED = Font(color="FF0000")
BOLD = Font(bold=True)
LABOR_ROWS = [
    ("design", "설계 인건비 (기구)"), ("fabrication", "제작 인건비"), ("assembly", "조립 인건비"), ("install", "설치 인건비"),
    ("commissioning", "시운전 인건비"), ("stabilization", "설비 안정화"), ("travel", "출장경비"),
]
MIN_MATERIAL_ROWS = 7
SYNTHETIC_NOTICE = "이 예측은 가상 데이터로 학습한 모델의 결과입니다. 참고용입니다."


def korean_amount(value: int) -> str:
    """460000000 → '사억육천만'. 십·백·천 앞의 '일'은 쓰지 않는다."""
    if value == 0:
        return "영"
    digits, small, big = "영일이삼사오육칠팔구", ["", "십", "백", "천"], ["", "만", "억", "조"]
    out, n, group = [], abs(int(value)), 0
    while n:
        n, chunk = divmod(n, 10_000)
        text = ""
        for pos in range(4):
            chunk, d = divmod(chunk, 10)
            if d:
                text = ("" if d == 1 and pos else digits[d]) + small[pos] + text
        if text:
            out.append(text + big[group])
        group += 1
    return ("마이너스 " if value < 0 else "") + "".join(reversed(out))


def _cell(ws, ref, value=None, *, bold=False, align=CENTER, fill=None, fmt=None, font=None, border=True, size=None):
    c = ws[ref]
    c.value = value
    if isinstance(value, str):
        c.data_type = "s"
    c.alignment = align
    c.font = font or Font(bold=bold, size=size or 10)
    if fill:
        c.fill = fill
    if fmt:
        c.number_format = fmt
    if border:
        c.border = BOX
    return c


def _merge(ws, rng, value=None, **style):
    ws.merge_cells(rng)
    first = rng.split(":")[0]
    _cell(ws, first, value, **style)
    if style.get("border", True):
        for row in ws[rng]:
            for c in row:
                c.border = BOX
    return ws[first]


def _page(ws, widths):
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.page_setup.paperSize, ws.page_setup.orientation = ws.PAPERSIZE_A4, "portrait"
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.print_options.horizontalCentered = True
    ws.sheet_view.showGridLines = False


def _date(value) -> date | None:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    return date.fromisoformat(value[:10]) if value else None


# ── 표지 ─────────────────────────────────────────────────────────────
def _cover(wb, body, company):
    ws = wb.create_sheet("표지")
    _page(ws, [12] * 7)
    if body.get("is_synthetic"):
        _merge(ws, "A22:G22", "가상 데이터 · 참고용 견적", bold=True, border=False)
    title = body.get("cover_title") or f"{body['project']['name']} 제작 조립"
    d = _date(body.get("quote_date"))
    for ref, text, size, bold in (("A8", "PROJECT 명", 14, False), ("A10", title, 22, True), ("A18", "견    적    서", 30, True),
                                  ("A30", f"제출일 : {d:%Y. %m. %d}" if d else "", 13, False), ("A34", company["name"], 20, True)):
        row = ref[1:]
        ws.merge_cells(f"A{row}:G{row}")
        _cell(ws, ref, text, bold=bold, size=size, border=False)
        ws.row_dimensions[int(row)].height = max(24, size * 1.8)


# ── 공사견적서 ───────────────────────────────────────────────────────
def _summary(wb, body, company):
    ws = wb.create_sheet("공사견적서")
    _page(ws, [14, 16, 10, 9, 9, 10, 16, 18])
    p, totals = body["project"], body["totals"]
    d = _date(body.get("quote_date"))
    _merge(ws, "B1:G2", "공 사 견 적 서", bold=True, size=18, fill=FILL)

    _cell(ws, "A4", "견적번호", bold=True, fill=FILL)
    _merge(ws, "B4:C4", f"Q NO : {body.get('quote_no') or ''}", align=LEFT)
    _cell(ws, "A5", "견 적 일", bold=True, fill=FILL)
    _merge(ws, "B5:C5", f"{d.year} 년 {d.month:02d}월  {d.day:02d}일" if d else "")
    _merge(ws, "A6:C6", "PROJECT명 :", bold=True, align=LEFT, fill=FILL)
    _merge(ws, "A7:C7", p["name"], bold=True, size=12, fill=FILL)
    _merge(ws, "A8:C9", p["customer"], bold=True, size=13, fill=FILL)

    _merge(ws, "D4:D7", "견적제출\n협력회사", bold=True, fill=FILL)
    for row, name, value in ((4, "등록번호", company["reg_no"]), (5, "주    소", company["address"]),
                             (6, "회 사 명", company["name"]), (7, "대 표 자", company["ceo"])):
        _merge(ws, f"E{row}:F{row}", name, bold=True, fill=FILL)
        _merge(ws, f"G{row}:H{row}", value, fill=FILL)
    _merge(ws, "D8:D9", "담당자", bold=True, fill=FILL)
    _merge(ws, "E8:F8", "부서/성명", bold=True, fill=FILL)
    _merge(ws, "G8:H8", company["contact"], fill=FILL)
    _merge(ws, "E9:F9", "TEL/FAX", bold=True, fill=FILL)
    _merge(ws, "G9:H9", company["tel"], fill=FILL)

    amount = totals["total_amount"]
    _cell(ws, "A11", "견적금액", bold=True, fill=FILL)
    _merge(ws, "B11:F11", f"{korean_amount(amount)}  원정 ₩{amount:,}", bold=True, fill=FILL)
    _merge(ws, "G11:H11", "VAT 별도", bold=True, fill=FILL)
    _cell(ws, "A12", "NEGO금액", bold=True)
    _merge(ws, "B12:H12", totals["nego_amount"] or None, fmt=MONEY, align=RIGHT)

    row = 14
    _merge(ws, f"A{row}:C{row}", "구      분", bold=True, fill=FILL)
    for col, name in zip("DEF", ("단 위", "수 량", "단 가")):
        _cell(ws, f"{col}{row}", name, bold=True, fill=FILL)
    _merge(ws, f"G{row}:H{row}", "금      액", bold=True, fill=FILL)
    for item in body["items"]:
        row += 1
        _merge(ws, f"A{row}:C{row}", item["name"])
        _cell(ws, f"D{row}", "대")
        _cell(ws, f"E{row}", item["quantity"])
        _cell(ws, f"F{row}", item["calc"]["unit_price"], fmt=MONEY, align=RIGHT)
        _merge(ws, f"G{row}:H{row}", item["calc"]["amount"], fmt=MONEY, align=RIGHT)
    if totals["nego_amount"]:
        row += 1
        _merge(ws, f"A{row}:F{row}", "NEGO")
        _merge(ws, f"G{row}:H{row}", -totals["nego_amount"], fmt=MONEY, align=RIGHT)
    row += 1
    _merge(ws, f"A{row}:F{row}", "합          계 (원)", bold=True, fill=FILL)
    _merge(ws, f"G{row}:H{row}", amount, bold=True, fmt=MONEY, align=RIGHT, fill=FILL)

    row += 2
    remarks = (body.get("remarks") or "").splitlines() or [""]
    height = max(4, len(remarks) + 1)
    _merge(ws, f"A{row}:E{row + height - 1}", "[특기사항]\n" + "\n".join(remarks), align=Alignment(vertical="top", wrap_text=True))
    terms = [("납 품 기 한", f"발주후 {body['delivery_days']}일" if body.get("delivery_days") else ""),
             ("견적유효기간", f"제출후 {body.get('validity_days') or 30}일"), ("대금지불조건", company["payment_terms"])]
    for i, (name, value) in enumerate(terms):
        _merge(ws, f"F{row + i}:G{row + i}", name, fill=FILL)
        _cell(ws, f"H{row + i}", value, fill=FILL)
    for r in range(4, row + height):
        ws.row_dimensions[r].height = 22


# ── 품목별 견적집계표 ────────────────────────────────────────────────
def _item_sheet(wb, index, item, body):
    ws = wb.create_sheet(f"집계표{index}")
    _page(ws, [5, 24, 16, 8, 8, 13, 15, 12])
    calc = item["calc"]
    _merge(ws, "A1:H1", "견   적    집   계   표", bold=True, size=16, fill=HEAD, border=False)
    _merge(ws, "A2:E2", f"ITEM 명 : {item['name']}", bold=True, align=LEFT, border=False)
    _merge(ws, "G2:H2", "(단위 : 원)", align=RIGHT, border=False)
    for col, name in zip("ABCDEFGH", ("NO", "품     명", "규  격", "단위", "수량", "단  가", "합  계", "비  고")):
        _cell(ws, f"{col}3", name, bold=True, fill=HEAD)
    state = {"row": 3}

    def line(no=None, name=None, spec=None, unit=None, qty=None, price=None, amount=None, note=None, bold=False, fill=None):
        state["row"] += 1
        r = state["row"]
        _cell(ws, f"A{r}", no, bold=True, fill=fill)
        _cell(ws, f"B{r}", name, bold=bold, align=LEFT if not bold else CENTER, fill=fill)
        _cell(ws, f"C{r}", spec, align=LEFT, fill=fill)
        _cell(ws, f"D{r}", unit, fill=fill)
        _cell(ws, f"E{r}", qty, align=RIGHT, fill=fill)
        _cell(ws, f"F{r}", price, fmt=MONEY, align=RIGHT, fill=fill)
        _cell(ws, f"G{r}", amount, fmt=MONEY, align=RIGHT, bold=bold, fill=fill)
        _cell(ws, f"H{r}", note, font=RED if note == "견적제외" else None, fill=fill)

    def detail(l):
        if l["excluded"]:
            line(name=l["name"], spec=l.get("spec"), unit=l.get("unit"), amount=0, note="견적제외")
        else:
            qty = l["quantity"]
            line(name=l["name"], spec=l.get("spec"), unit=l.get("unit"), qty=int(qty) if float(qty).is_integer() else qty,
                 price=l["unit_price"], amount=l["amount"])

    by = {c: [l for l in item["lines"] if l["category"] == c] for c in ("material", "labor", "transport", "equipment")}

    line(no=1, name=item.get("equipment_type") or "", bold=True)
    for l in by["material"]:
        detail(l)
    for _ in range(max(0, MIN_MATERIAL_ROWS - len(by["material"]))):
        line()
    line(name="소      계", amount=calc["subtotals"]["material"], bold=True)

    line(no=2)
    for _ in range(3):
        line(amount=0)
    line(name="소      계", amount=0, bold=True)

    line(no=3, name="인 건 비", bold=True)
    used = set()
    for kind, default_name in LABOR_ROWS:
        found = next((l for l in by["labor"] if l.get("labor_kind") == kind), None)
        if found:
            used.add(id(found))
            detail(found)
        else:
            line(name=default_name, spec="기구", unit="M/D", amount=0)
    for l in by["labor"]:
        if id(l) not in used:
            detail(l)
    line(name="소   계", amount=calc["subtotals"]["labor"], bold=True)

    line(no=4, name="포장 & 운송경비", bold=True)
    for l in by["transport"]:
        detail(l)
    line(name="소   계", amount=calc["subtotals"]["transport"], bold=True)

    line(no=5, name="장비사용료", bold=True)
    for l in by["equipment"]:
        detail(l)
    line(name="소      계", amount=calc["subtotals"]["equipment"], bold=True)

    line(no=6, name="합      계", amount=calc["subtotal"], bold=True, fill=HEAD)
    line(no=7, name="기업이윤", unit="%", qty=round(body["profit_rate"] * 100, 2), amount=calc["profit"])
    line(name="공과잡비", unit="%", qty=round(body["overhead_rate"] * 100, 2), amount=calc["overhead"])
    line(name="안전관리비", unit="%", qty=round((body.get("safety_rate") or 0) * 100, 2),
         amount=calc["safety"] if body.get("safety_applied") else None)
    line(name="합      계", amount=calc["unit_price"], bold=True, fill=HEAD)


# ── 사내용 리포트 ────────────────────────────────────────────────────
def _report(wb, body, payload):
    ws = wb.create_sheet("원가·납기 리포트")
    _page(ws, [22, 20, 16, 16, 16, 16, 16])
    state = {"row": 0}

    def put(*values, bold=False, font=None, fmts=()):
        state["row"] += 1
        for i, v in enumerate(values):
            c = ws.cell(state["row"], i + 1, v)
            if isinstance(v, str):
                c.data_type = "s"
            c.font = font or Font(bold=bold or i == 0 and len(values) > 1, size=10)
            c.alignment = Alignment(vertical="center", wrap_text=True)
            if i < len(fmts) and fmts[i]:
                c.number_format = fmts[i]

    def gap(title):
        state["row"] += 1
        put(title, bold=True)

    put("사내용 — 고객 제출 금지", font=Font(bold=True, size=14, color="FF0000"))
    gap("1. 견적 요약")
    put("공사명", body["project"]["name"])
    put("고객사", body["project"]["customer"])
    put("견적금액", body["totals"]["total_amount"], fmts=(None, MONEY))
    put("확정자", payload.get("confirmed_by"))
    put("확정 시각", payload.get("confirmed_at"))
    put("견적 소요 시간(분)", payload.get("minutes"))

    p = payload.get("prediction")
    if not p:
        gap("2. 예측")
        put("예측 없음 — 이 견적은 예측을 실행하지 않고 확정했습니다.")
        return
    m = p["model"]
    gap("2. 모델")
    put("모델 버전", f"v{m['version']}")
    put("학습 일시", m.get("trained_at"))
    put("학습 자료", f"실제 {m['n_real']}건 / 가상 {m['n_synthetic']}건")
    if m["data_stage"] != "real":
        put(SYNTHETIC_NOTICE, font=Font(bold=True, color="FF0000"))

    gap("3. 예측")
    put("양식 산출 원가", p["formula"]["cost"], fmts=(None, MONEY))
    put("예측 원가", p["cost"]["pred"], "범위", p["cost"]["low"], p["cost"]["high"], fmts=(None, MONEY, None, MONEY, MONEY))
    put("예상 마진", p["margin"]["expected"], "범위 상한 기준", p["margin"]["conservative"], fmts=(None, "0.0%", None, "0.0%"))
    put("예측 소요일수", p["days"]["pred"], "범위", p["days"]["low"], p["days"]["high"])
    put("요청 납기일수", p["days"]["requested"])
    put("확정 납품기한", body.get("delivery_days"), "예측과의 차이",
        None if body.get("delivery_days") is None else body["delivery_days"] - p["days"]["pred"])
    put("BOM 사용", "예" if p["bom_used"] else "아니오 (BOM 없이 예측)")
    risk = p["risk"]
    put("종합 등급", risk["overall"])
    for key, name in (("profit", "수익성"), ("delivery", "납기"), ("gap", "산출 괴리")):
        put(name, risk[key], (risk.get("reasons") or {}).get(key))

    gap("4. 영향요인")
    put("원가", "값", "영향", bold=True)
    for f in p["factors"]["cost"]:
        put(f["label"], f["value"], f["effect"], fmts=(None, "#,##0.##", "+0.0%;-0.0%"))
    put("소요일수", "값", "영향(일)", bold=True)
    for f in p["factors"]["days"]:
        put(f["label"], f["value"], f["effect"], fmts=(None, "#,##0.##", "+0.0;-0.0"))

    gap("5. 유사 프로젝트")
    put("프로젝트ID", "공사명", "구분", "유사도", "견적금액", "정산 원가", "실제 소요일수", bold=True)
    for s in p["similar"]:
        put(s["project_code"], s["name"], "가상" if s["is_synthetic"] else "실제", s["similarity"], s["quote_amount"],
            s["actual_cost"], s["actual_days"], fmts=(None, None, None, "0.00", MONEY, MONEY))


def build_quote_xlsx(session: Session, quote: Quote, internal: bool = False) -> tuple[str, bytes]:
    """확정 견적을 엑셀로 만든다. (파일 이름, 내용)을 돌려준다."""
    Q.require_confirmed(quote)
    payload = Q.quote_payload(session, quote)
    company = get_company(session)
    wb = Workbook()
    wb.remove(wb.active)
    _cover(wb, payload, company)
    _summary(wb, payload, company)
    for i, item in enumerate(payload["items"], start=1):
        _item_sheet(wb, i, item, payload)
    if internal:
        _report(wb, payload, payload)
    buf = BytesIO()
    wb.save(buf)
    d = _date(payload.get("quote_date"))
    name = "".join(ch for ch in payload["project"]["name"] if ch not in '\\/:*?"<>|')
    filename = f"견적서_{name}_v{quote.version}_{d:%y%m%d}{'_사내용' if internal else ''}.xlsx"
    return filename, buf.getvalue()
