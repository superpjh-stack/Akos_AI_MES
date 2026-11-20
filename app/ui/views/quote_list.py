"""화면 2. 견적 목록. 설계: docs/설계/06-화면.md"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

import pandas as pd  # noqa: E402
import streamlit as st  # noqa: E402

from app.ui import api  # noqa: E402
from app.ui.common import kind, show_error, won  # noqa: E402

STATUS = {"전체": None, "작성 중": "draft", "확정": "confirmed"}
STATUS_LABEL = {"draft": "작성 중", "confirmed": "확정"}
ss = st.session_state


def open_quote(quote_id: int) -> None:
    """견적 작성 화면에서 이 견적을 열게 한다."""
    for key in ("quote", "quote_id", "q_items", "prediction", "bom_peek"):
        ss.pop(key, None)
    ss.open_quote_id = quote_id
    try:
        st.switch_page(Path(__file__).parent / "quote_edit.py")
    except Exception:  # 화면 틀(main.py) 없이 이 화면만 띄운 경우
        st.success("왼쪽 메뉴의 「견적 작성」으로 가면 이 견적이 열립니다.")


st.title("견적 목록")
f1, f2, f3 = st.columns([2, 3, 2])
status = f1.radio("상태", list(STATUS), horizontal=True)
search = f2.text_input("검색 (공사명, 고객사, 프로젝트ID)")
with_synth = f3.checkbox("가상 프로젝트 포함", value=False)

try:
    params = {"include_synthetic": str(with_synth).lower()} | ({"status": STATUS[status]} if STATUS[status] else {}) | ({"q": search} if search else {})
    rows = api.get("/quotes", params=params)
except api.ApiError as e:
    show_error(e)
    st.stop()

if not rows:
    st.info("조건에 맞는 견적이 없습니다. 「견적 작성」에서 새 견적을 시작하세요.")
    st.stop()

st.dataframe(
    pd.DataFrame([{
        "구분": kind(r["is_synthetic"]), "프로젝트ID": r["project_code"], "공사명": r["name"], "고객사": r["customer"],
        "판": r["version"], "상태": STATUS_LABEL[r["status"]], "견적금액": r["total_amount"], "예측 원가": r["cost_pred"],
        "예상 마진": r["margin"], "종합 등급": r["risk"] or "-", "소요 시간(분)": r["minutes"], "견적일": r["quote_date"],
    } for r in rows]),
    hide_index=True, width="stretch",
    column_config={"견적금액": st.column_config.NumberColumn(format="localized"), "예측 원가": st.column_config.NumberColumn(format="localized"),
                   "예상 마진": st.column_config.NumberColumn(format="percent")},
)
st.caption(f"{len(rows)}건")

labels = {f"{r['project_code']} · {r['name']} · {r['version']}판 · {STATUS_LABEL[r['status']]}": r for r in rows}
picked = labels[st.selectbox("견적 선택", list(labels))]
qid = picked["id"]
try:
    q = api.get(f"/quotes/{qid}")
except api.ApiError as e:
    show_error(e)
    st.stop()

st.subheader(f"{q['project']['name']} · {q['version']}판")
c1, c2, c3, c4 = st.columns(4)
c1.metric("견적금액", won(q["totals"]["total_amount"]))
pred = q.get("prediction")
c2.metric("양식 산출 원가", won(q["totals"]["formula_cost"]))
c3.metric("예측 원가", won(pred["cost"]["pred"]) if pred else "-")
c4.metric("납품기한 / 예측 소요일수", f"{q.get('delivery_days') or '-'} / {pred['days']['pred'] if pred else '-'} 일")
if pred and pred["model"]["data_stage"] != "real":
    st.caption(f"⚠️ 예측은 가상 데이터가 섞인 모델(v{pred['model']['version']})의 값입니다. 참고용입니다.")
st.dataframe(
    pd.DataFrame([{"품목": i["name"], "설비유형": i["equipment_type"], "대수": i["quantity"], "품목 단가": i["calc"]["unit_price"],
                   "금액": i["calc"]["amount"]} for i in q["items"]]),
    hide_index=True, width="stretch",
    column_config={"품목 단가": st.column_config.NumberColumn(format="localized"), "금액": st.column_config.NumberColumn(format="localized")},
)

b1, b2, b3, b4 = st.columns(4)
if b1.button("열기", type="primary", width="stretch"):
    open_quote(qid)
if q["status"] == "confirmed":
    if b2.button("새 버전 만들기", width="stretch"):
        try:
            open_quote(api.post(f"/quotes/{qid}/revise")["id"])
        except api.ApiError as e:
            show_error(e)
    try:
        for column, internal, label in ((b3, False, "엑셀 (고객 제출용)"), (b4, True, "엑셀 (사내용)")):
            content = api.get(f"/quotes/{qid}/export", params={"internal": str(internal).lower()}, raw=True).content
            column.download_button(label, content, file_name=f"견적서_{q['project']['name']}_v{q['version']}{'_사내용' if internal else ''}.xlsx",
                                   width="stretch", key=f"dl_{qid}_{internal}")
    except api.ApiError as e:
        show_error(e)
else:
    if b2.button("초안 삭제", width="stretch"):
        try:
            api.delete(f"/quotes/{qid}")
            st.rerun()
        except api.ApiError as e:
            show_error(e)
