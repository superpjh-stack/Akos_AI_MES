"""화면 4. 수익성 현황. 설계: docs/설계/06-화면.md. 대상은 실제 프로젝트의 견적이다(가상 제외)."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

import altair as alt  # noqa: E402
import pandas as pd  # noqa: E402
import streamlit as st  # noqa: E402

from app.ui import api  # noqa: E402
from app.ui.common import million, model_badge, show_error  # noqa: E402

GROUPS = {"산업군": "industry", "주 설비유형": "equipment_type"}
MONEY = st.column_config.NumberColumn(format="localized")

head_l, head_r = st.columns([3, 2])
head_l.title("수익성 현황")
model_badge(head_r)
st.caption("실제 프로젝트의 견적만 집계합니다. 예상 마진은 견적금액과 AI 예측 원가로 계산한 값이며 예측을 실행한 견적에만 있습니다.")

group_label = st.radio("묶음", list(GROUPS), horizontal=True)
try:
    profit = api.get("/analytics/profitability", params={"group": GROUPS[group_label]})
    risky = api.get("/analytics/risky-quotes")
    timing = api.get("/analytics/quote-time")
    versus = api.get("/analytics/prediction-vs-actual")
except api.ApiError as e:
    show_error(e)
    st.stop()

rows = profit["rows"]
n_quotes = sum(r["quotes"] for r in rows)
predicted = sum(r["predicted"] for r in rows)
avg_margin = sum(r["avg_margin"] * r["predicted"] for r in rows if r["avg_margin"] is not None) / predicted if predicted else None
k1, k2, k3, k4 = st.columns(4)
k1.metric("견적 건수", f"{n_quotes}건")
k2.metric("견적금액 합", million(sum(r["amount"] for r in rows)))
k3.metric("평균 예상 마진", "-" if avg_margin is None else f"{avg_margin:.1%}", f"목표 {profit['target_margin']:.0%}", delta_color="off")
k4.metric("주의·위험 견적", f"{len(risky)}건")

st.subheader("견적 소요 시간")
t1, t2, t3 = st.columns(3)
t1.metric("확정 견적 평균", "-" if timing["avg_minutes"] is None else f"{timing['avg_minutes']:.0f}분", f"{timing['count']}건 기준", delta_color="off")
t2.metric("도입 전 기준", "-" if timing["baseline_minutes"] is None else f"{timing['baseline_minutes']:.0f}분")
t3.metric("단축률", "-" if timing["reduction"] is None else f"{timing['reduction']:.0%}", f"목표 {timing['goal']:.0%} 이상", delta_color="off")
if timing["baseline_minutes"] is None:
    st.info("도입 전 평균 견적 소요시간을 「모델 관리 → 기준정보」에 입력하면 단축률이 계산됩니다.")
st.caption("소요 시간은 견적 작성 화면에서 견적을 시작한 때부터 확정한 때까지입니다. 일괄 적재한 과거 견적과 가상 견적은 들어가지 않습니다.")

st.subheader(f"{group_label}별 예상 마진")
if not rows:
    st.info("견적이 아직 없습니다. 「견적 작성」에서 견적을 만들고 예측을 실행하면 여기에 나타납니다.")
else:
    frame = pd.DataFrame([{group_label: r["group"], "견적 건수": r["quotes"], "예측한 견적": r["predicted"], "견적금액 합": r["amount"],
                           "평균 예상 마진": r["avg_margin"]} for r in rows])
    chart_data = frame.dropna(subset=["평균 예상 마진"])
    if chart_data.empty:
        st.info("예측을 실행한 견적이 없어 마진을 그릴 수 없습니다.")
    else:
        bars = alt.Chart(chart_data).mark_bar().encode(
            x=alt.X(f"{group_label}:N", sort="-y", title=None), y=alt.Y("평균 예상 마진:Q", axis=alt.Axis(format="%"), title="평균 예상 마진"),
            tooltip=[group_label, alt.Tooltip("평균 예상 마진:Q", format=".1%"), "예측한 견적"])
        target = alt.Chart(pd.DataFrame({"목표": [profit["target_margin"]]})).mark_rule(color="red", strokeDash=[6, 4]).encode(y="목표:Q")
        st.altair_chart(bars + target, width="stretch")
        st.caption(f"붉은 점선은 목표 마진 {profit['target_margin']:.0%}입니다.")
    st.dataframe(frame, hide_index=True, width="stretch",
                 column_config={"견적금액 합": MONEY, "평균 예상 마진": st.column_config.NumberColumn(format="percent")})

st.subheader("저수익·납기 위험 견적")
if not risky:
    st.info("주의·위험 등급인 견적이 없습니다.")
else:
    st.dataframe(pd.DataFrame([{"등급": r["risk"], "프로젝트ID": r["project_code"], "공사명": r["name"],
                                "상태": "확정" if r["status"] == "confirmed" else "작성 중", "견적금액": r["total_amount"],
                                "예상 마진": r["margin"], "납기 초과일": r["delivery_over_days"], "사유": " / ".join(r["reasons"])} for r in risky]),
                 hide_index=True, width="stretch", column_config={"견적금액": MONEY, "예상 마진": st.column_config.NumberColumn(format="percent")})

st.subheader("예측 대 실제 (현장 검증)")
st.caption("예측을 실행했고 정산이 등록된 실제 프로젝트입니다. 사업계획서의 성능 검증은 이 표의 실제 프로젝트로 합니다.")
if not versus:
    st.info("완료된 실제 프로젝트가 없습니다. 프로젝트가 끝나면 「프로젝트 데이터 → 정산 등록」에서 정산을 넣으세요.")
else:
    st.dataframe(pd.DataFrame([{"프로젝트ID": v["project_code"], "공사명": v["name"], "모델": f"v{v['model_version']} ({v['model_stage']})",
                                "예측 원가": v["cost_pred"], "실제 원가": v["actual_cost"], "원가 오차": v["cost_error"],
                                "예측 일수": v["days_pred"], "실제 일수": v["actual_days"], "일수 차이": v["days_diff"]} for v in versus]),
                 hide_index=True, width="stretch",
                 column_config={"예측 원가": MONEY, "실제 원가": MONEY, "원가 오차": st.column_config.NumberColumn(format="percent")})
