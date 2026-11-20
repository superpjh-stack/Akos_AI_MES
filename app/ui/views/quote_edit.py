"""화면 1. 견적 작성. 설계: docs/설계/06-화면.md

위에서 아래로 담당자가 일하는 순서다: 견적 조건 → 품목과 내역 → 예측 → 확정과 출력.
입력을 바꿀 때마다 금액을 다시 계산해 보여주고(저장하지 않음), 저장은 버튼을 누를 때 한다.
"""

import json
import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

import pandas as pd  # noqa: E402
import streamlit as st  # noqa: E402

from app.ui import api  # noqa: E402
from app.ui.common import GRADE_BOX, kind, million, model_badge, show_error, won  # noqa: E402

CATEGORY = {"material": "재료", "labor": "인건비", "transport": "운송", "equipment": "장비"}
LABOR = {"design": "설계", "fabrication": "제작", "assembly": "조립", "install": "설치", "commissioning": "시운전",
         "stabilization": "안정화", "travel": "출장"}
CATEGORY_R = {v: k for k, v in CATEGORY.items()}
LABOR_R = {v: k for k, v in LABOR.items()}
LINE_COLUMNS = ["구분", "품명", "규격", "단위", "수량", "단가", "견적제외", "인건비종류"]
ss = st.session_state


# ── 상태 ─────────────────────────────────────────────────────────────
def lines_frame(lines: list[dict]) -> pd.DataFrame:
    rows = [{"구분": CATEGORY.get(l["category"], "재료"), "품명": l.get("name") or "", "규격": l.get("spec") or "",
             "단위": l.get("unit") or "", "수량": float(l.get("quantity") or 0), "단가": int(l.get("unit_price") or 0),
             "견적제외": bool(l.get("excluded")), "인건비종류": LABOR.get(l.get("labor_kind") or "", "")} for l in lines]
    frame = pd.DataFrame(rows, columns=LINE_COLUMNS)
    return frame.astype({"수량": float, "단가": "Int64", "견적제외": bool}) if rows else frame


def frame_lines(frame: pd.DataFrame) -> list[dict]:
    out = []
    for row in frame.to_dict("records"):
        name = str(row.get("품명") or "").strip()
        if not name and not row.get("단가"):
            continue
        category = CATEGORY_R.get(row.get("구분") or "재료", "material")
        out.append({
            "category": category, "name": name, "spec": row.get("규격") or None, "unit": row.get("단위") or None,
            "quantity": float(row["수량"]) if pd.notna(row.get("수량")) else 0,
            "unit_price": int(row["단가"]) if pd.notna(row.get("단가")) else 0, "excluded": bool(row.get("견적제외")),
            "labor_kind": LABOR_R.get(row.get("인건비종류") or "") if category == "labor" else None,
        })
    return out


def new_item(data: dict | None = None) -> dict:
    data = data or {}
    return {"uid": uuid.uuid4().hex[:8], "name": data.get("name", ""), "equipment_type": data.get("equipment_type", "AGV"),
            "width_mm": data.get("width_mm"), "length_mm": data.get("length_mm"), "payload_ton": data.get("payload_ton"),
            "quantity": data.get("quantity") or 1, "lines_df": lines_frame(data.get("lines", [])), "ver": 0, "basis": None}


def load_quote(payload: dict) -> None:
    ss.quote = payload
    ss.quote_id = payload["id"]
    ss.q_items = [new_item(it) for it in payload["items"]]
    ss.prediction = payload.get("prediction")
    ss.bom_peek = None
    ss.pop("open_quote_id", None)


def reset() -> None:
    for key in ("quote", "quote_id", "q_items", "prediction", "bom_peek", "open_quote_id"):
        ss.pop(key, None)


def current_body(project: dict, rates: dict, closing: dict) -> dict:
    items = [{"name": it["name"], "equipment_type": it["equipment_type"], "width_mm": it["width_mm"],
              "length_mm": it["length_mm"], "payload_ton": it["payload_ton"], "quantity": it["quantity"],
              "lines": frame_lines(it["edited"])} for it in ss.q_items]
    return {"project": project, "items": items} | rates | closing


# ── 시작 ─────────────────────────────────────────────────────────────
head_l, head_r = st.columns([3, 2])
head_l.title("견적 작성")
model = model_badge(head_r)

if ss.get("open_quote_id") and ss.get("quote_id") != ss.open_quote_id:
    try:
        load_quote(api.get(f"/quotes/{ss.open_quote_id}"))
    except api.ApiError as e:
        show_error(e)
        ss.pop("open_quote_id", None)

try:
    codes = api.get("/codes")
    settings = api.get("/settings")
except api.ApiError as e:
    show_error(e)
    st.stop()

if "quote" not in ss:
    st.subheader("새 견적 시작")
    st.caption("프로젝트 기본 정보를 넣으면 견적 초안이 만들어집니다. 이때부터 견적 소요 시간을 잽니다.")
    with st.form("new_quote"):
        c1, c2, c3 = st.columns(3)
        name = c1.text_input("프로젝트명")
        customer = c2.text_input("고객사")
        industry = c3.selectbox("산업군", codes["industry"])
        if st.form_submit_button("견적 시작", type="primary"):
            try:
                load_quote(api.post("/quotes", json={"project": {"name": name, "customer": customer, "industry": industry}}))
                st.rerun()
            except api.ApiError as e:
                show_error(e)
    st.info("작성 중이거나 확정한 견적은 왼쪽 메뉴의 「견적 목록」에서 다시 열 수 있습니다.")
    st.stop()

quote = ss.quote
locked = quote["status"] == "confirmed"
qid = quote["id"]
p = quote["project"]

top_l, top_r = st.columns([4, 1])
state = "확정" if locked else "작성 중"
top_l.markdown(f"**{p['project_code']}** · {quote['version']}판 · {state}" + (f" · 확정자 {quote['confirmed_by']}" if locked else ""))
if top_r.button("다른 견적 새로 시작", width="stretch"):
    reset()
    st.rerun()
if locked:
    st.success("확정된 견적입니다. 고칠 수 없습니다. 고치려면 아래에서 새 버전을 만드세요.")

# ── 1. 견적 조건 ─────────────────────────────────────────────────────
st.subheader("1. 견적 조건")
c1, c2, c3, c4 = st.columns(4)
project = {
    "name": c1.text_input("프로젝트명", p["name"], disabled=locked),
    "customer": c2.text_input("고객사", p["customer"], disabled=locked),
    "industry": c3.selectbox("산업군", codes["industry"], index=codes["industry"].index(p["industry"]) if p["industry"] in codes["industry"] else 0, disabled=locked),
    "requested_days": c4.number_input("요청 납기 (발주 후 일수)", value=p.get("requested_days"), min_value=0, step=10, disabled=locked,
                                      help="비워 두면 납기 위험을 판단하지 않습니다."),
}
c5, c6, c7, c8 = st.columns(4)
project["install_overseas"] = c5.selectbox("설치", ["국내", "해외"], index=int(bool(p.get("install_overseas"))), disabled=locked) == "해외"
project["install_included"] = c6.selectbox("설치 공사", ["견적 제외", "견적 포함"], index=int(bool(p.get("install_included"))), disabled=locked) == "견적 포함"
project["electrical_included"] = c7.selectbox("전장·제어", ["제외", "포함"], index=int(bool(p.get("electrical_included"))), disabled=locked) == "포함"
project["free_issue"] = c8.selectbox("사급품", ["없음", "있음"], index=int(bool(p.get("free_issue"))), disabled=locked) == "있음"

# ── 2. 품목과 내역 ───────────────────────────────────────────────────
st.subheader("2. 품목과 견적 내역")
r1, r2, r3, r4 = st.columns(4)
rates = {
    "profit_rate": r1.number_input("기업이윤 (%)", value=round(quote["profit_rate"] * 100, 2), step=0.5, min_value=0.0, disabled=locked) / 100,
    "overhead_rate": r2.number_input("공과잡비 (%)", value=round(quote["overhead_rate"] * 100, 2), step=0.5, min_value=0.0, disabled=locked) / 100,
    "safety_applied": r3.selectbox(f"안전관리비 {settings['safety_rate'] * 100:g}%", ["미적용", "적용"], index=int(bool(quote["safety_applied"])), disabled=locked) == "적용",
    "nego_amount": r4.number_input("NEGO 금액 (원)", value=int(quote["nego_amount"] or 0), step=1_000_000, min_value=0, disabled=locked),
}

if not locked:
    if st.button("＋ 품목 추가"):
        ss.q_items.append(new_item({"name": f"품목 {len(ss.q_items) + 1}"}))
        st.rerun()
if not ss.q_items:
    st.info("품목이 없습니다. 「＋ 품목 추가」를 눌러 시작하세요.")

for tab, item in zip(st.tabs([it["name"] or "이름 없음" for it in ss.q_items]) if ss.q_items else [], ss.q_items):
    uid = item["uid"]
    with tab:
        a1, a2, a3, a4, a5, a6 = st.columns([3, 2, 1.3, 1.3, 1.3, 1.2])
        item["name"] = a1.text_input("품목명", item["name"], key=f"name_{uid}", disabled=locked)
        types = codes["equipment_type"]
        item["equipment_type"] = a2.selectbox("설비유형", types, index=types.index(item["equipment_type"]) if item["equipment_type"] in types else 0, key=f"type_{uid}", disabled=locked)
        item["width_mm"] = a3.number_input("폭 (mm)", value=item["width_mm"], min_value=0, step=100, key=f"w_{uid}", disabled=locked)
        item["length_mm"] = a4.number_input("길이 (mm)", value=item["length_mm"], min_value=0, step=100, key=f"l_{uid}", disabled=locked)
        item["payload_ton"] = a5.number_input("적재 (톤)", value=item["payload_ton"], min_value=0.0, step=0.1, key=f"t_{uid}", disabled=locked)
        item["quantity"] = a6.number_input("대수", value=item["quantity"], min_value=0, step=1, key=f"q_{uid}", disabled=locked)

        if not locked:
            b1, b2, _ = st.columns([2, 1.2, 5])
            if b1.button("비슷한 과거 품목에서 내역 제안받기", key=f"suggest_{uid}", help="같은 설비유형의 가장 비슷한 과거 품목에서 재료 파트와 M/D를 가져와 크기에 맞게 보정합니다. 지금 내역을 바꿔 넣습니다."):
                try:
                    s = api.post(f"/quotes/{qid}/suggest-lines", json={k: item[k] for k in ("equipment_type", "width_mm", "length_mm", "payload_ton", "quantity")})
                    if s["lines"]:
                        item["lines_df"], item["basis"] = lines_frame(s["lines"]), s["basis"]
                        item["ver"] += 1
                        st.rerun()
                    else:
                        st.warning("같은 설비유형의 과거 품목이 없습니다. 내역을 직접 넣으세요.")
                except api.ApiError as e:
                    show_error(e)
            if b2.button("이 품목 삭제", key=f"del_{uid}"):
                ss.q_items = [x for x in ss.q_items if x["uid"] != uid]
                st.rerun()
        if item["basis"]:
            b = item["basis"]
            st.caption(f"제안 기준: {b['project_code']} 「{b['project_name']}」의 {b['item_name']} · 유사도 {b['similarity']:.2f} · "
                       f"재료 ×{b['material_factor']:.2f}, 제작·조립 M/D ×{b['md_factor']:.2f} · **{kind(b['is_synthetic'])}** 프로젝트 · 값을 확인하고 고치세요")

        item["edited"] = st.data_editor(
            item["lines_df"], num_rows="fixed" if locked else "dynamic", width="stretch", hide_index=True, disabled=locked,
            key=f"lines_{uid}_{item['ver']}",
            column_config={
                "구분": st.column_config.SelectboxColumn(options=list(CATEGORY_R), required=True),
                "수량": st.column_config.NumberColumn(min_value=0.0, step=0.5),
                "단가": st.column_config.NumberColumn(format="localized", min_value=0, step=10_000),
                "견적제외": st.column_config.CheckboxColumn(help="'견적제외'로 찍고 금액은 0으로 계산합니다."),
                "인건비종류": st.column_config.SelectboxColumn(options=[""] + list(LABOR_R), default="", help="인건비일 때만 고릅니다. 공수(M/D) 집계에 씁니다."),
            },
        )

closing_defaults = {"delivery_days": quote.get("delivery_days"), "validity_days": quote.get("validity_days") or 30,
                    "remarks": quote.get("remarks") or ""}
body = current_body(project, rates, closing_defaults)
try:
    calc = api.post("/quotes/calculate", json=body)
except api.ApiError as e:
    show_error(e)
    st.stop()
if locked:  # 확정 견적은 확정 시점에 얼려 둔 금액을 보여준다
    calc = {"items": [{"name": it["name"], "quantity": it["quantity"], **it["calc"]} for it in quote["items"]], **quote["totals"]}

if calc["items"]:
    st.dataframe(
        pd.DataFrame([{"품목": i["name"], "대수": i["quantity"], "합계(이윤 전)": i["subtotal"], "기업이윤": i["profit"],
                       "공과잡비": i["overhead"], "안전관리비": i["safety"], "품목 단가": i["unit_price"], "금액": i["amount"]} for i in calc["items"]]),
        hide_index=True, width="stretch",
        column_config={c: st.column_config.NumberColumn(format="localized") for c in ("합계(이윤 전)", "기업이윤", "공과잡비", "안전관리비", "품목 단가", "금액")},
    )
st.markdown(f"### 견적금액  {won(calc['total_amount'])} 원  <small>(VAT 별도)</small>", unsafe_allow_html=True)

# ── BOM ──────────────────────────────────────────────────────────────
with st.expander(f"BOM 엑셀 붙이기 (선택) — 지금 {quote['bom']['rows']}행" + ("" if quote["bom"]["rows"] else ", 없어도 예측됩니다")):
    st.caption("아코스 구매BOM 엑셀을 올리면 BOM 행 수·유닛 수·메이커 수가 예측에 쓰입니다. 품목을 먼저 저장한 뒤 올리세요.")
    upload = st.file_uploader("구매BOM 엑셀 (.xlsx)", type=["xlsx"], disabled=locked)
    if upload and st.button("시트 확인"):
        try:
            api.put(f"/quotes/{qid}", json=body)
            ss.bom_peek = api.post(f"/quotes/{qid}/bom", files={"file": (upload.name, upload.getvalue())})["sheets"]
        except api.ApiError as e:
            show_error(e)
    if upload and ss.get("bom_peek"):
        options = ["연결 안 함"] + [f"{i + 1}. {it['name']}" for i, it in enumerate(ss.q_items)]
        mapping = {}
        for sheet in ss.bom_peek:
            pick = st.selectbox(f"시트 「{sheet['name']}」 ({sheet['rows']}행) → 품목", options, key=f"bom_{sheet['name']}")
            mapping[sheet["name"]] = None if pick == "연결 안 함" else options.index(pick)
        if st.button("BOM 적재", type="primary"):
            try:
                done = api.post(f"/quotes/{qid}/bom", files={"file": (upload.name, upload.getvalue())}, data={"sheet_map": json.dumps(mapping)})
                ss.quote = api.get(f"/quotes/{qid}")
                ss.bom_peek = None
                st.success(f"BOM {done['rows']}행을 넣었습니다. 예측을 다시 실행하세요.")
            except api.ApiError as e:
                show_error(e)

# ── 3. 예측 ──────────────────────────────────────────────────────────
st.subheader("3. 원가·납기 예측")
if not locked and st.button("예측 실행", type="primary", disabled=not calc["items"]):
    try:
        ss.quote = api.put(f"/quotes/{qid}", json=body)
        ss.prediction = api.post(f"/quotes/{qid}/predict")
        st.rerun()
    except api.ApiError as e:
        show_error(e)
        if e.code == "no_active_model":
            try:
                similar = api.get(f"/quotes/{qid}/similar")
                if similar:
                    st.markdown("**유사 프로젝트** (예측 모델 없이도 볼 수 있습니다)")
                    st.dataframe(pd.DataFrame([{"구분": kind(s["is_synthetic"]), "프로젝트ID": s["project_code"], "공사명": s["name"],
                                                "유사도": s["similarity"], "견적금액": s["quote_amount"], "정산 원가": s["actual_cost"],
                                                "실제 소요일수": s["actual_days"]} for s in similar]), hide_index=True, width="stretch")
            except api.ApiError:
                pass

pred = ss.get("prediction")
stale = bool(pred and pred["formula"]["cost"] != calc["formula_cost"]) and not locked
if not pred:
    st.info("견적 내역을 채운 뒤 「예측 실행」을 누르세요." if not locked else "이 견적은 예측 없이 확정했습니다.")
else:
    if stale:
        st.warning("내역이 바뀌었습니다. 아래 숫자는 이전 내역의 예측입니다. 다시 예측하세요.")
    m = pred["model"]
    if m["data_stage"] != "real":
        st.caption(f"⚠️ 가상 데이터가 섞인 모델(v{m['version']}, 가상 {m['n_synthetic']}건 / 실제 {m['n_real']}건)의 예측입니다. 참고용입니다.")
    k1, k2, k3, k4 = st.columns(4)
    formula = pred["formula"]["cost"]
    k1.metric("양식 산출 원가", million(formula), help="견적 내역의 합계(이윤·공과잡비 전) × 대수")
    k2.metric("AI 예측 원가", million(pred["cost"]["pred"]), f"{(pred['cost']['pred'] - formula) / formula:+.1%} (양식 산출 대비)" if formula else None, delta_color="inverse")
    margin = pred["margin"]
    k3.metric("예상 마진", "-" if margin["expected"] is None else f"{margin['expected']:.1%}",
              None if margin["expected"] is None else f"목표 {margin['target']:.0%} 대비 {(margin['expected'] - margin['target']) * 100:+.1f}%p")
    days = pred["days"]
    k4.metric("예상 소요일수", f"{days['pred']}일", None if days["requested"] is None else f"요청 {days['requested']}일 대비 {days['pred'] - days['requested']:+d}일", delta_color="inverse")
    st.caption(
        f"예측 범위 — 원가 {pred['cost']['low'] / 1e6:,.0f}–{pred['cost']['high'] / 1e6:,.0f} 백만 원, 소요일수 {days['low']}–{days['high']}일. "
        "과거 10건 중 8건이 이 범위 안에 들었습니다." + ("" if pred["bom_used"] else " · BOM 없이 예측")
    )
    risk = pred["risk"]
    g1, g2, g3 = st.columns(3)
    for box, key, title in ((g1, "profit", "수익성"), (g2, "delivery", "납기"), (g3, "gap", "산출 괴리")):
        with box:
            GRADE_BOX.get(risk[key], st.info)(f"**{title} · {risk[key]}**  \n{(risk.get('reasons') or {}).get(key, '')}")

    f1, f2 = st.columns(2)
    with f1:
        st.markdown("**원가에 영향을 준 요인**")
        st.dataframe(pd.DataFrame([{"요인": f["label"], "값": "" if f["value"] is None else (f"{f['value']:,.2f}".rstrip("0").rstrip(".") if isinstance(f["value"], (int, float)) else str(f["value"])),
                                    "원가 영향": f["effect"]} for f in pred["factors"]["cost"]]), hide_index=True, width="stretch",
                     column_config={"원가 영향": st.column_config.NumberColumn(format="percent")})
    with f2:
        st.markdown("**소요일수에 영향을 준 요인**")
        st.dataframe(pd.DataFrame([{"요인": f["label"], "값": "" if f["value"] is None else (f"{f['value']:,.2f}".rstrip("0").rstrip(".") if isinstance(f["value"], (int, float)) else str(f["value"])),
                                    "일수 영향": round(f["effect"], 1)} for f in pred["factors"]["days"]]), hide_index=True, width="stretch",
                     column_config={"일수 영향": st.column_config.NumberColumn(format="%+.1f 일")})
    st.caption("영향은 학습한 프로젝트들의 평균 대비, 이 요인이 이번 예측을 얼마나 올리거나 내렸는지입니다. 원인이 아니라 모델이 본 관련성입니다.")
    st.markdown("**유사 프로젝트**")
    st.dataframe(
        pd.DataFrame([{"구분": kind(s["is_synthetic"]), "프로젝트ID": s["project_code"], "공사명": s["name"], "유사도": s["similarity"],
                       "견적금액": s["quote_amount"], "정산 원가": s["actual_cost"], "실제 소요일수": s["actual_days"],
                       "가까운 점": ", ".join(s["closest"]), "다른 점": ", ".join(s["farthest"])} for s in pred["similar"]]),
        hide_index=True, width="stretch",
        column_config={"유사도": st.column_config.ProgressColumn(min_value=0, max_value=1, format="%.2f"),
                       "견적금액": st.column_config.NumberColumn(format="localized"), "정산 원가": st.column_config.NumberColumn(format="localized")},
    )

# ── 4. 확정과 출력 ───────────────────────────────────────────────────
st.subheader("4. 확정과 출력")
d1, d2, d3 = st.columns(3)
suggested = quote.get("delivery_days") or (pred["days"]["pred"] if pred else project["requested_days"])
closing = {
    "delivery_days": d1.number_input("납품기한 (발주 후 일수)", value=suggested, min_value=0, step=5, disabled=locked,
                                     help="예측 소요일수를 기본값으로 제안합니다. 담당자가 정합니다."),
    "validity_days": d2.number_input("견적유효기간 (제출 후 일수)", value=closing_defaults["validity_days"], min_value=0, disabled=locked),
}
who = d3.text_input("확정 담당자", quote.get("confirmed_by") or "", placeholder="이름", disabled=locked)
closing["remarks"] = st.text_area("특기사항", closing_defaults["remarks"], disabled=locked, placeholder="1) 견적이외의 항목제외")
body = current_body(project, rates, closing)

if not locked:
    checks = []
    if not pred or stale:
        checks.append("예측 없이(또는 이전 내역의 예측으로) 확정합니다.")
    elif pred["risk"]["overall"] == "위험":
        checks.append("위험 등급입니다. 그래도 확정합니다.")
    acknowledged = all(st.checkbox(text, key=f"ack_{i}") for i, text in enumerate(checks))
    b1, b2, _ = st.columns([1, 1, 3])
    if b1.button("임시 저장", width="stretch"):
        try:
            ss.quote = api.put(f"/quotes/{qid}", json=body)
            st.success("저장했습니다.")
        except api.ApiError as e:
            show_error(e)
    if b2.button("확정", type="primary", width="stretch", disabled=not (who.strip() and calc["items"] and acknowledged)):
        try:
            api.put(f"/quotes/{qid}", json=body)
            load_quote(api.post(f"/quotes/{qid}/confirm", json={"confirmed_by": who}))
            st.rerun()
        except api.ApiError as e:
            show_error(e)
    st.caption("확정해야 견적서를 출력할 수 있습니다. 확정하려면 담당자 이름을 적으세요. AI 숫자는 담당자가 확정해야 견적서가 됩니다.")
else:
    e1, e2, e3 = st.columns(3)
    try:
        for column, internal, label in ((e1, False, "견적서 엑셀 (고객 제출용)"), (e2, True, "견적서 엑셀 (사내용 · 예측 리포트 포함)")):
            response = api.get(f"/quotes/{qid}/export", params={"internal": str(internal).lower()}, raw=True)
            filename = f"견적서_{p['name']}_v{quote['version']}{'_사내용' if internal else ''}.xlsx"
            column.download_button(label, response.content, file_name=filename, width="stretch",
                                   mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", key=f"dl_{internal}")
    except api.ApiError as e:
        show_error(e)
    if e3.button("새 버전 만들기", width="stretch"):
        try:
            load_quote(api.post(f"/quotes/{qid}/revise"))
            st.rerun()
        except api.ApiError as e:
            show_error(e)
    if quote.get("minutes") is not None:
        st.caption(f"견적 소요 시간: {quote['minutes']:.0f}분 (입력 시작부터 확정까지)")
