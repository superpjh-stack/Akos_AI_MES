"""화면 3. 프로젝트 데이터: 목록, 일괄 적재, 정산 등록. 설계: docs/설계/06-화면.md"""

import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

import pandas as pd  # noqa: E402
import streamlit as st  # noqa: E402

from app.ui import api  # noqa: E402
from app.ui.common import kind, show_error, won  # noqa: E402

STATUS = {"전체": None, "견적": "quote", "진행": "active", "완료": "done"}
STATUS_LABEL = {v: k for k, v in STATUS.items() if v}
SYNTH = {"실제만": "real", "가상만": "synthetic", "전체": "all"}
MONEY = st.column_config.NumberColumn(format="localized")
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

st.title("프로젝트 데이터")
try:
    codes = api.get("/codes")
    dataset = api.get("/models/dataset")
except api.ApiError as e:
    show_error(e)
    st.stop()
st.caption(f"학습 가능한 프로젝트: 실제 {dataset['learnable_real']}건 / 가상 {dataset['learnable_synthetic']}건 · "
           f"정답값(정산 원가·납품일)이 없어 학습에서 빠진 실제 프로젝트 {dataset['real_excluded']}건")

tab_list, tab_ingest, tab_settle = st.tabs(["프로젝트 목록", "일괄 적재", "정산 등록"])

# ── 목록 ─────────────────────────────────────────────────────────────
with tab_list:
    f1, f2, f3, f4, f5 = st.columns([1.3, 1.5, 1.5, 1.5, 2])
    synth = f1.selectbox("구분", list(SYNTH))
    status = f2.selectbox("상태", list(STATUS))
    industry = f3.selectbox("산업군", ["전체"] + codes["industry"])
    equipment = f4.selectbox("주 설비유형", ["전체"] + codes["equipment_type"])
    search = f5.text_input("검색 (공사명, 고객사, 프로젝트ID)")
    params = {"synthetic": SYNTH[synth], "size": 500}
    params |= {"status": STATUS[status]} if STATUS[status] else {}
    params |= {"industry": industry} if industry != "전체" else {}
    params |= {"equipment_type": equipment} if equipment != "전체" else {}
    params |= {"q": search} if search else {}
    try:
        listing = api.get("/projects", params=params)
    except api.ApiError as e:
        show_error(e)
        listing = {"total": 0, "items": []}
    items = listing["items"]
    if not items:
        st.info("조건에 맞는 프로젝트가 없습니다. 「일괄 적재」에서 과거 프로젝트를 올리거나 「견적 작성」에서 새 견적을 시작하세요.")
    else:
        st.dataframe(
            pd.DataFrame([{
                "구분": kind(r["is_synthetic"]), "프로젝트ID": r["project_code"], "공사명": r["name"], "고객사": r["customer"],
                "산업군": r["industry"], "주 설비유형": r["main_equipment"], "총 대수": r["total_units"],
                "상태": STATUS_LABEL.get(r["status"], r["status"]), "견적금액": r["quote_amount"], "정산 원가": r["actual_cost"],
                "실제 소요일수": r["actual_days"], "학습 사용": "예" if r["learnable"] else "아니오",
            } for r in items]),
            hide_index=True, width="stretch", column_config={"견적금액": MONEY, "정산 원가": MONEY},
        )
        st.caption(f"{listing['total']}건")
        labels = {f"{r['project_code']} · {r['name']}": r for r in items}
        chosen = labels[st.selectbox("프로젝트 선택", list(labels))]
        try:
            d = api.get(f"/projects/{chosen['id']}")
        except api.ApiError as e:
            show_error(e)
            d = None
        if d:
            st.subheader(f"{d['name']}  ·  {kind(d['is_synthetic'])}")
            l, r = st.columns(2)
            with l:
                st.markdown("**품목**")
                st.dataframe(pd.DataFrame([{"품목": i["name"], "설비유형": i["equipment_type"], "폭": i["width_mm"], "길이": i["length_mm"],
                                            "적재(톤)": i["payload_ton"], "대수": i["quantity"]} for i in d["items"]]), hide_index=True, width="stretch")
                st.markdown("**견적**")
                st.dataframe(pd.DataFrame([{"판": q["version"], "상태": "확정" if q["status"] == "confirmed" else "작성 중",
                                            "견적금액": q["total_amount"], "견적일": q["quote_date"], "확정자": q["confirmed_by"]} for q in d["quotes"]]),
                             hide_index=True, width="stretch", column_config={"견적금액": MONEY})
                st.markdown(f"**BOM** · {d['bom']['rows']}행, 메이커 {d['bom']['makers']}곳, 사급 {d['bom']['free_issue_rows']}행")
            with r:
                st.markdown("**실행예산**")
                b = d["budget"]
                if b:
                    st.dataframe(pd.DataFrame([{"항목": n, "금액": b[k]} for n, k in (
                        ("수주가", "contract_amount"), ("재료비", "material_total"), ("노무비", "labor_total"), ("직접경비", "expense_total"),
                        ("제조 직접비 계", "direct_cost_total"), ("제조간접비", "indirect_cost"), ("일반관리비", "admin_cost"), ("총원가", "total_cost"))]),
                        hide_index=True, width="stretch", column_config={"금액": MONEY})
                else:
                    st.caption("없음")
                st.markdown("**정산 (정답값)**")
                s = d["settlement"]
                if s:
                    st.dataframe(pd.DataFrame([{"항목": n, "값": s[k]} for n, k in (
                        ("재료비", "material_cost"), ("노무비", "labor_cost"), ("직접경비", "expense_cost"), ("설계비", "design_cost"),
                        ("정산 원가", "actual_cost"), ("실제 소요일수", "actual_days"))]), hide_index=True, width="stretch",
                        column_config={"값": MONEY})
                    st.caption(f"납품일 {s['delivered_date']}")
                else:
                    st.caption("아직 없음. 프로젝트가 끝나면 「정산 등록」에서 넣으세요.")
            if not d["is_synthetic"]:
                with st.expander("실행 품의 엑셀 올리기 (총괄장 시트)"):
                    budget_file = st.file_uploader("실행 품의 (.xls, .xlsx)", type=["xls", "xlsx"], key="budget_file")
                    if budget_file and st.button("실행예산 적재"):
                        try:
                            done = api.post(f"/projects/{d['id']}/budget", files={"file": (budget_file.name, budget_file.getvalue())})
                            st.success(f"제조 직접비 계 {won(done['direct_cost_total'])}원, 세부 {done['detail_rows']}줄을 넣었습니다.")
                        except api.ApiError as e:
                            show_error(e)

# ── 일괄 적재 ────────────────────────────────────────────────────────
with tab_ingest:
    st.markdown("과거 프로젝트를 표준 적재 양식(엑셀) 한 파일에 여러 건 담아 올립니다. 오류가 하나라도 있으면 아무것도 넣지 않습니다.")
    try:
        template = api.get("/ingest/template", raw=True).content
        st.download_button("표준 적재 양식 내려받기 (예시 한 건 포함)", template, file_name="표준적재양식.xlsx", mime=XLSX)
    except api.ApiError as e:
        show_error(e)
    st.caption("학습에 쓰이려면 상태가 '완료'이고 정산 시트에 정산원가·납품일, 프로젝트 시트에 수주일이 있어야 합니다.")
    upload = st.file_uploader("작성한 양식 올리기 (.xlsx)", type=["xlsx"], key="ingest_file")
    overwrite = st.checkbox("같은 프로젝트ID가 이미 있으면 덮어쓰기")
    if upload:
        files = {"file": (upload.name, upload.getvalue())}
        try:
            check = api.post("/ingest/standard", params={"dry_run": "true", "overwrite": str(overwrite).lower()}, files=files)
            st.success(f"검증 통과: 프로젝트 {len(check['projects'])}건 ({', '.join(check['projects'][:8])}{' …' if len(check['projects']) > 8 else ''})")
            if check["warnings"]:
                st.warning(f"경고 {len(check['warnings'])}건 — 적재는 됩니다. 내용을 확인하세요.")
                st.dataframe(pd.DataFrame(check["warnings"]).rename(columns={"sheet": "시트", "row": "행", "column": "열", "message": "내용"}), hide_index=True, width="stretch")
            if st.button("적재", type="primary"):
                done = api.post("/ingest/standard", params={"overwrite": str(overwrite).lower()}, files=files)
                st.success(f"프로젝트 {len(done['projects'])}건을 넣었습니다. 모델 관리에서 재학습하면 반영됩니다.")
        except api.ApiError as e:
            st.error(e.message)
            if e.details:
                st.dataframe(pd.DataFrame(e.details).rename(columns={"sheet": "시트", "row": "행", "column": "열", "message": "이유"}), hide_index=True, width="stretch")

# ── 정산 등록 ────────────────────────────────────────────────────────
with tab_settle:
    st.markdown("프로젝트가 끝나면 실제로 든 원가와 납품일을 넣습니다. 이 값이 모델이 배우는 정답입니다.")
    try:
        real = api.get("/projects", params={"synthetic": "real", "size": 500})["items"]
    except api.ApiError as e:
        show_error(e)
        real = []
    if not real:
        st.info("실제 프로젝트가 없습니다.")
    else:
        labels = {f"{r['project_code']} · {r['name']} · {STATUS_LABEL.get(r['status'], r['status'])}{' · 정산 있음' if r['actual_cost'] else ''}": r for r in real}
        target = labels[st.selectbox("프로젝트", list(labels), key="settle_project")]
        st.caption("구분별 금액을 넣으면 합계를 정산 원가로 씁니다. 합계만 알면 정산 원가 칸에만 넣으세요. "
                   "정산 원가 = 재료비 + 노무비 + 직접경비 + 설계비 (기업이윤·공과잡비 제외).")
        with st.form("settlement"):
            m1, m2, m3, m4 = st.columns(4)
            material = m1.number_input("재료비 (원)", min_value=0, step=1_000_000, value=None)
            labor = m2.number_input("노무비 (원)", min_value=0, step=1_000_000, value=None)
            expense = m3.number_input("직접경비 (원)", min_value=0, step=1_000_000, value=None)
            design = m4.number_input("설계비 (원)", min_value=0, step=1_000_000, value=None)
            n1, n2, n3 = st.columns(3)
            total = n1.number_input("정산 원가 합계 (원)", min_value=0, step=1_000_000, value=None)
            order = n2.date_input("수주일", value=date.fromisoformat(target["order_date"]) if target["order_date"] else None)
            delivered = n3.date_input("납품일", value=None)
            k1, k2, k3 = st.columns(3)
            md_design = k1.number_input("실제 설계 공수 (M/D)", min_value=0.0, step=1.0, value=None)
            md_fab = k2.number_input("실제 제작 공수 (M/D)", min_value=0.0, step=1.0, value=None)
            md_asm = k3.number_input("실제 조립 공수 (M/D)", min_value=0.0, step=1.0, value=None)
            if st.form_submit_button("정산 저장", type="primary"):
                if delivered is None:
                    st.error("납품일을 넣어야 합니다.")
                else:
                    try:
                        done = api.put(f"/projects/{target['id']}/settlement", json={
                            "material_cost": material, "labor_cost": labor, "expense_cost": expense, "design_cost": design,
                            "actual_cost": total, "delivered_date": delivered.isoformat(), "order_date": order.isoformat() if order else None,
                            "actual_md_design": md_design, "actual_md_fabrication": md_fab, "actual_md_assembly": md_asm})
                        s = done["settlement"]
                        st.success(f"저장했습니다. 정산 원가 {won(s['actual_cost'])}원, 실제 소요일수 {s['actual_days']}일.")
                        ds = done["dataset"]
                        if done["learnable"]:
                            st.info(f"이 프로젝트는 이제 학습에 쓰입니다. 학습 가능한 실제 프로젝트 {ds['learnable_real']}건"
                                    + (f" (실제 {ds['next_stage_at']}건이 되면 다음 단계로 넘어갑니다)" if ds["next_stage_at"] else ""))
                        else:
                            st.warning("정산은 저장했지만 확정 견적이 없어 학습에는 쓰이지 않습니다. 견적을 확정하세요.")
                    except api.ApiError as e:
                        show_error(e)
