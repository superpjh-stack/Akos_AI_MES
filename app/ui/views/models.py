"""화면 5. 모델 관리: 학습 자료, 재학습, 지표, 설명가능성, 버전 이력, 기준정보. 설계: docs/설계/06-화면.md"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

import altair as alt  # noqa: E402
import pandas as pd  # noqa: E402
import streamlit as st  # noqa: E402

from app.ui import api  # noqa: E402
from app.ui.common import NOTICE, show_error  # noqa: E402

STAGE = {"synthetic": "가상 단계", "mixed": "혼합 단계", "real": "실데이터 단계"}
EVAL = {"synthetic": "가상", "real": "실제"}
BASIS = {"synthetic_rule": "가상 데이터 생성 규칙의 요인을 기준으로 계산했습니다.", "expert": "전문가가 고른 변수를 기준으로 계산했습니다.",
         None: "전문가 변수가 없어 계산하지 않았습니다. 아래에서 입력하세요."}

st.title("모델 관리")
try:
    dataset = api.get("/models/dataset")
    active = api.get("/models/active")
    versions = api.get("/models")
    factors = api.get("/models/expert-factors")
    settings = api.get("/settings")
except api.ApiError as e:
    show_error(e)
    st.stop()

if active is None or active["data_stage"] != "real":
    st.warning(NOTICE, icon="⚠️")  # 닫을 수 없는 고정 안내문

# ── 학습 자료 ────────────────────────────────────────────────────────
st.subheader("학습 자료")
d1, d2, d3, d4 = st.columns(4)
d1.metric("학습 가능 · 실제", f"{dataset['learnable_real']}건")
d2.metric("학습 가능 · 가상", f"{dataset['learnable_synthetic']}건")
d3.metric("정답값 없는 실제 프로젝트", f"{dataset['real_excluded']}건", help="완료 상태가 아니거나 정산 원가·납품일·확정 견적이 없는 프로젝트")
d4.metric("지금 단계", STAGE[dataset["stage"]])
if dataset["next_stage_at"]:
    nxt = "혼합 단계(가상+실제로 학습, 실제로 평가)" if dataset["stage"] == "synthetic" else "실데이터 단계(실제로 학습·평가)"
    st.caption(f"학습 가능한 실제 프로젝트가 {dataset['next_stage_at']}건이 되면 {nxt}로 넘어갑니다. 지금 {dataset['learnable_real']}건입니다.")

if dataset["synthetic_total"] == 0:
    st.info("가상 프로젝트가 없습니다. 실데이터가 충분해질 때까지 학습 절차를 돌리려면 가상 프로젝트가 필요합니다.")
    if st.button("가상 프로젝트 300건 만들기"):
        try:
            done = api.post("/synthetic/generate")
            st.success(f"가상 프로젝트 {done['created']}건을 만들었습니다. 모든 가상 프로젝트에는 '가상' 표시가 붙습니다.")
            st.rerun()
        except api.ApiError as e:
            show_error(e)

# ── 재학습 ───────────────────────────────────────────────────────────
st.subheader("재학습")
include = True
if dataset["stage"] == "real":
    include = st.checkbox("가상 프로젝트도 학습에 포함 (평가는 항상 실제 프로젝트로만 합니다)", value=True)
total = dataset["learnable_real"] + dataset["learnable_synthetic"]
if st.button("재학습 실행", type="primary", disabled=total < dataset["min_train_rows"]):
    with st.spinner("학습 중입니다. 1분 안에 끝납니다."):
        try:
            new = api.post("/models/train", json={"include_synthetic": include})
            st.success(f"모델 v{new['version']}을 만들어 운영 모델로 바꿨습니다.")
            st.rerun()
        except api.ApiError as e:
            show_error(e)
if total < dataset["min_train_rows"]:
    st.caption(f"학습 가능한 프로젝트가 {total}건입니다. {dataset['min_train_rows']}건 이상이어야 학습할 수 있습니다.")

# ── 지표 ─────────────────────────────────────────────────────────────
st.subheader("운영 모델")
if active is None:
    st.info("운영 중인 모델이 없습니다. 재학습을 실행하세요.")
else:
    m = active["metrics"]
    st.markdown(f"**v{active['version']}** · {STAGE[active['data_stage']]} · 학습 자료 실제 {active['n_real']}건 / 가상 {active['n_synthetic']}건 · "
                f"평가 자료 **{EVAL[active['eval_data']]}** {m.get('n_eval')}건 · 학습 {str(active['trained_at'])[:16].replace('T', ' ')}")
    judgement = active["judgement"]
    st.dataframe(pd.DataFrame([{"지표": j["label"], "값": None if j["value"] is None else round(j["value"], 1), "목표": j["goal"],
                                "판정": j["verdict"]} for j in judgement.values()]), hide_index=True, width="stretch")
    if active["eval_data"] != "real":
        st.caption("판정이 '가상 기준'인 것은 목표 달성 여부를 말하지 않는다는 뜻입니다. 가상 데이터의 오차는 생성할 때 넣은 잡음 크기가 정합니다.")
    extra = [("원가 MAE", f"{m['cost_mae'] / 1e6:,.1f} 백만 원"), ("납기 RMSE", f"{m['days_rmse']:.1f}일")]
    if m.get("cost_mape_baseline_formula") is not None:
        extra.append(("기준선 · 양식 산출 원가를 그대로 쓴 경우의 원가 MAPE", f"{m['cost_mape_baseline_formula']:.1f}%"))
    if m.get("days_mae_baseline_requested") is not None:
        extra.append(("기준선 · 요청 납기를 그대로 쓴 경우의 납기 MAE", f"{m['days_mae_baseline_requested']:.1f}일"))
    st.caption(" · ".join(f"{k} {v}" for k, v in extra))

    w1, w2 = st.columns(2)
    for column, target, title in ((w1, "cost", "원가"), (w2, "days", "소요일수")):
        with column:
            st.markdown(f"**{title} 모델 — 중요 변수**")
            top = active["importance"][target][:10]
            frame = pd.DataFrame({"변수": [i["label"] for i in top], "중요도": [i["value"] for i in top]})
            st.altair_chart(alt.Chart(frame).mark_bar().encode(
                x=alt.X("중요도:Q", title="중요도 (평균 영향 크기)"), y=alt.Y("변수:N", sort="-x", title=None),
                tooltip=["변수", alt.Tooltip("중요도:Q", format=".3f")]).properties(height=320), width="stretch")
            st.caption("앙상블 가중치: " + ", ".join(f"{k} {v:.2f}" for k, v in active["weights"][target].items()))

    # ── 설명가능성 ───────────────────────────────────────────────────
    st.subheader("설명가능성")
    st.caption("AI가 뽑은 주요 변수와 견적·설계·PM 전문가가 고른 주요 변수가 얼마나 겹치는지 봅니다. " + BASIS[m.get("explain_basis")])
    labels = {c["label"]: c["feature"] for c in factors["choices"]}
    by_feature = {v: k for k, v in labels.items()}
    with st.form("expert"):
        st.markdown("전문가가 고른 주요 변수를 **중요한 순서대로** 고르세요 (보통 5개).")
        e1, e2 = st.columns(2)
        cost_pick = e1.multiselect("원가에 영향이 큰 변수", list(labels), default=[by_feature[f] for f in factors["cost"] if f in by_feature])
        days_pick = e2.multiselect("소요일수에 영향이 큰 변수", list(labels), default=[by_feature[f] for f in factors["days"] if f in by_feature])
        if st.form_submit_button("전문가 변수 저장"):
            try:
                api.put("/models/expert-factors", json={"cost": [labels[x] for x in cost_pick], "days": [labels[x] for x in days_pick]})
                st.success("저장하고 운영 모델의 설명가능성 지표를 다시 계산했습니다.")
                st.rerun()
            except api.ApiError as e:
                show_error(e)

# ── 버전 이력 ────────────────────────────────────────────────────────
st.subheader("버전 이력")
if not versions:
    st.caption("아직 학습한 모델이 없습니다.")
else:
    st.dataframe(pd.DataFrame([{
        "버전": f"v{v['version']}", "운영": "●" if v["is_active"] else "", "학습 일시": str(v["trained_at"])[:16].replace("T", " "),
        "단계": STAGE[v["data_stage"]], "실제": v["n_real"], "가상": v["n_synthetic"], "평가 자료": EVAL[v["eval_data"]],
        "원가 MAPE(%)": None if v["cost_mape"] is None else round(v["cost_mape"], 1),
        "납기 적중률(%)": None if v["days_hit_rate"] is None else round(v["days_hit_rate"], 1),
        "납기 MAE(일)": None if v["days_mae"] is None else round(v["days_mae"], 1)} for v in versions]), hide_index=True, width="stretch")
    others = [v["version"] for v in versions if not v["is_active"]]
    if others:
        r1, r2 = st.columns([2, 5])
        back = r1.selectbox("되돌릴 버전", [f"v{x}" for x in others])
        if r2.button("이 버전을 운영 모델로"):
            try:
                api.post(f"/models/{back[1:]}/activate")
                st.rerun()
            except api.ApiError as e:
                show_error(e)

# ── 기준정보 ─────────────────────────────────────────────────────────
with st.expander("기준정보 (요율, 단가, 기준, 회사 정보)"):
    with st.form("settings"):
        s1, s2, s3, s4 = st.columns(4)
        profit = s1.number_input("기업이윤 (%)", value=settings["profit_rate"] * 100, step=0.5, min_value=0.0)
        overhead = s2.number_input("공과잡비 (%)", value=settings["overhead_rate"] * 100, step=0.5, min_value=0.0)
        safety = s3.number_input("안전관리비 (%)", value=settings["safety_rate"] * 100, step=0.01, min_value=0.0)
        safety_on = s4.selectbox("안전관리비 기본 적용", ["미적용", "적용"], index=int(settings["safety_applied"]))
        p1, p2, p3, p4 = st.columns(4)
        target_margin = p1.number_input("목표 마진 (%)", value=settings["target_margin"] * 100, step=1.0, min_value=0.0, help="임시값 10%. 아코스 기준으로 바꾸세요.")
        gap = p2.number_input("산출 괴리 기준 (%)", value=settings["gap_threshold"] * 100, step=1.0, min_value=0.0)
        validity = p3.number_input("견적유효기간 (일)", value=settings["validity_days"], step=5, min_value=0)
        baseline = p4.number_input("도입 전 평균 견적 소요시간 (분)", value=settings["baseline_quote_minutes"], step=10.0, min_value=0.0,
                                   help="견적 시간 50% 단축의 비교 기준입니다.")
        c = settings["company"]
        q1, q2, q3 = st.columns(3)
        company = {"name": q1.text_input("회사명", c["name"]), "reg_no": q2.text_input("등록번호", c["reg_no"]), "ceo": q3.text_input("대표자", c["ceo"]),
                   "address": st.text_input("주소", c["address"])}
        q4, q5, q6 = st.columns(3)
        company |= {"contact": q4.text_input("담당자 (부서/성명)", c["contact"]), "tel": q5.text_input("TEL/FAX", c["tel"]),
                    "payment_terms": q6.text_input("대금지불조건", c["payment_terms"])}
        if st.form_submit_button("기준정보 저장"):
            try:
                api.put("/settings", json={
                    "profit_rate": profit / 100, "overhead_rate": overhead / 100, "safety_rate": safety / 100,
                    "safety_applied": safety_on == "적용", "target_margin": target_margin / 100, "gap_threshold": gap / 100,
                    "validity_days": int(validity), "baseline_quote_minutes": baseline, "company": company})
                st.success("저장했습니다. 새로 만드는 견적부터 적용됩니다.")
            except api.ApiError as e:
                show_error(e)
