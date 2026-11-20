"""견적 작성 화면 시안. 가짜 데이터로만 동작하며 API와 DB를 쓰지 않는다.

실행: .venv/bin/streamlit run app/ui/prototype.py
예측 숫자와 유사 프로젝트는 모두 꾸며낸 예시다. 농협사료 건의 견적 내역만 실제 견적서 값이다.
"""

import pandas as pd
import streamlit as st

st.set_page_config(page_title="견적 작성 (시안)", layout="wide")

MD_PRICE = {"설계": 300_000, "제작": 250_000, "조립": 230_000}

ITEMS = pd.DataFrame(
    [
        ["벌크 AGV (호퍼 3톤)", "AGV", 2100, 4000, 3.0, 6],
        ["완제품 AGV", "AGV", 1546, 2900, 1.5, 4],
        ["마이크로징 AGV", "AGV", 1170, 2000, 0.1, 2],
    ],
    columns=["품목명", "설비유형", "폭(mm)", "길이(mm)", "적재(톤)", "대수"],
)

LINES = {
    "벌크 AGV (호퍼 3톤)": [
        ("재료", "FRAME PART", "2100W×4000L", "Set", 1, 8_750_000),
        ("재료", "BATTERY~COVER PART", "2100W×4000L", "Set", 1, 4_000_000),
        ("재료", "HOPPER Part", "", "Set", 1, 4_000_000),
        ("재료", "MISCELLANEOUS PART", "2100W×4500L", "Set", 1, 2_750_000),
        ("재료", "DUST COLLECTOR", "집진기", "Set", 1, 1_100_000),
        ("재료", "구매품 PART", "", "Set", 1, 5_400_000),
        ("인건비", "설계 인건비 (기구)", "기구", "M/D", 8, MD_PRICE["설계"]),
        ("인건비", "제작 인건비", "기구", "M/D", 20, MD_PRICE["제작"]),
        ("인건비", "조립 인건비", "기구", "M/D", 10, MD_PRICE["조립"]),
        ("운송", "아코스 ~설치장소", "11톤", "대", 1, 300_000),
        ("운송", "포장", "", "식", 1, 100_000),
    ],
    "완제품 AGV": [
        ("재료", "FRAME PART", "1546W×2900L", "Set", 1, 7_750_000),
        ("재료", "BATTERY~COVER PART", "1546W×2900L", "Set", 1, 2_700_000),
        ("재료", "Conveyor Part", "1546W×2900L", "Set", 1, 3_100_000),
        ("재료", "MISCELLANEOUS PART", "1546W×2900L", "Set", 1, 2_750_000),
        ("재료", "구매품 PART", "", "Set", 1, 2_600_000),
        ("재료", "STOPPER", "", "Set", 2, 450_000),
        ("인건비", "설계 인건비 (기구)", "기구", "M/D", 15, MD_PRICE["설계"]),
        ("인건비", "제작 인건비", "기구", "M/D", 18, MD_PRICE["제작"]),
        ("인건비", "조립 인건비", "기구", "M/D", 10, MD_PRICE["조립"]),
        ("운송", "아코스 ~설치장소", "11톤", "대", 1, 300_000),
        ("운송", "포장", "", "식", 1, 100_000),
    ],
    "마이크로징 AGV": [
        ("재료", "FRAME PART", "1170W×2000L", "Set", 1, 7_350_000),
        ("재료", "BATTERY~COVER PART", "1170W×2000L", "Set", 1, 3_100_000),
        ("재료", "HOPPER Part", "1170W×2000L", "Set", 1, 2_700_000),
        ("재료", "MISCELLANEOUS PART", "1170W×2000L", "Set", 1, 2_750_000),
        ("재료", "DUST COLLECTOR", "집진기", "Set", 1, 1_007_143),
        ("재료", "구매품 PART", "", "Set", 1, 1_950_000),
        ("인건비", "설계 인건비 (기구)", "기구", "M/D", 25, MD_PRICE["설계"]),
        ("인건비", "제작 인건비", "기구", "M/D", 20, MD_PRICE["제작"]),
        ("인건비", "조립 인건비", "기구", "M/D", 10, MD_PRICE["조립"]),
        ("운송", "아코스 ~설치장소", "11톤", "대", 1, 300_000),
        ("운송", "포장", "", "식", 1, 100_000),
    ],
}
LINE_COLS = ["구분", "품명", "규격", "단위", "수량", "단가"]


def won(v: float) -> str:
    return f"{round(v):,}"


def item_price(lines: pd.DataFrame, profit: float, overhead: float) -> dict:
    subtotal = round((lines["수량"] * lines["단가"]).sum())
    p = round(subtotal * profit / 100)
    o = round(subtotal * overhead / 100)
    return {"subtotal": subtotal, "profit": p, "overhead": o, "price": subtotal + p + o}


ss = st.session_state
ss.setdefault("predicted", False)
ss.setdefault("confirmed", False)

# ── 머리 ─────────────────────────────────────────────────────────────
head_l, head_r = st.columns([3, 2])
head_l.title("견적 작성")
head_l.caption("화면 시안입니다. 예측 숫자와 유사 프로젝트는 꾸며낸 예시입니다.")
head_r.warning("**가상 데이터 학습 모델 v3** · 가상 300건 / 실제 0건 · 예측은 참고용입니다", icon="⚠️")

# ── 1. 견적 조건 ─────────────────────────────────────────────────────
st.subheader("1. 견적 조건")
c1, c2, c3, c4 = st.columns(4)
c1.text_input("프로젝트명", "농협 사료 AGV", disabled=ss.confirmed)
c2.text_input("고객사", "러셀로보틱스", disabled=ss.confirmed)
c3.selectbox("산업군", ["사료/물류", "자동차", "2차전지", "FPD/반도체", "기타"], disabled=ss.confirmed)
requested = c4.number_input("요청 납기 (발주 후 일수)", value=200, step=10, disabled=ss.confirmed)
c5, c6, c7, c8 = st.columns(4)
c5.selectbox("설치", ["국내", "해외"], disabled=ss.confirmed)
c6.selectbox("설치 공사", ["견적 제외", "견적 포함"], disabled=ss.confirmed)
c7.selectbox("전장·제어", ["제외", "포함"], disabled=ss.confirmed)
c8.selectbox("사급품", ["있음", "없음"], disabled=ss.confirmed)

with st.expander("BOM 엑셀 붙이기 (선택) — 없어도 예측됩니다"):
    st.file_uploader("구매BOM 엑셀", type=["xlsx"], disabled=ss.confirmed)
    st.caption("BOM을 붙이면 BOM 행 수·유닛 수·메이커 수가 예측에 쓰입니다.")

# ── 2. 품목 ──────────────────────────────────────────────────────────
st.subheader("2. 품목")
st.caption("품목을 추가하면 같은 설비유형의 비슷한 과거 품목에서 재료 파트와 M/D를 채워 드립니다.")
items = st.data_editor(
    ITEMS,
    num_rows="dynamic",
    width="stretch",
    disabled=ss.confirmed,
    column_config={
        "설비유형": st.column_config.SelectboxColumn(
            options=["Conveyor", "Lifter", "Diverter", "AGV", "Manual Port", "기타"]
        )
    },
    key="items",
)

# ── 3. 견적 내역 ─────────────────────────────────────────────────────
st.subheader("3. 견적 내역")
r1, r2, r3, r4 = st.columns(4)
profit = r1.number_input("기업이윤 (%)", value=7.0, step=0.5, disabled=ss.confirmed)
overhead = r2.number_input("공과잡비 (%)", value=5.0, step=0.5, disabled=ss.confirmed)
r3.selectbox("안전관리비 2.66%", ["미적용", "적용"], disabled=ss.confirmed)
nego = r4.number_input("NEGO 금액 (원)", value=0, step=1_000_000, disabled=ss.confirmed)

names = [n for n in items["품목명"].dropna().tolist() if n]
total = 0
formula_cost = 0
summary = []
if names:
    for tab, name in zip(st.tabs(names), names):
        with tab:
            base = pd.DataFrame(LINES.get(name, []), columns=LINE_COLS)
            if name in LINES:
                st.caption("제안 기준: SYN-0142 「가상 사료/물류 AGV #142」 품목 · 유사도 0.87 · 크기 보정 ×1.04 · **가상**")
            else:
                st.caption("비슷한 과거 품목이 없어 빈 표로 시작합니다.")
            lines = st.data_editor(
                base,
                num_rows="dynamic",
                width="stretch",
                disabled=ss.confirmed,
                column_config={
                    "구분": st.column_config.SelectboxColumn(options=["재료", "인건비", "운송", "장비"]),
                    "단가": st.column_config.NumberColumn(format="localized"),
                },
                key=f"lines_{name}",
            )
            lines = lines.fillna({"수량": 0, "단가": 0})
            calc = item_price(lines, profit, overhead)
            qty = int(items.loc[items["품목명"] == name, "대수"].fillna(0).iloc[0])
            m1, m2, m3, m4 = st.columns(4)
            m1.metric("합계 (이윤 전)", won(calc["subtotal"]))
            m2.metric(f"기업이윤 {profit:g}%", won(calc["profit"]))
            m3.metric(f"공과잡비 {overhead:g}%", won(calc["overhead"]))
            m4.metric("품목 단가", won(calc["price"]))
            total += calc["price"] * qty
            formula_cost += calc["subtotal"] * qty
            summary.append({"품목": name, "대수": qty, "단가": calc["price"], "금액": calc["price"] * qty})

quote_amount = total - nego
st.dataframe(
    pd.DataFrame(summary),
    width="stretch",
    hide_index=True,
    column_config={
        "단가": st.column_config.NumberColumn(format="localized"),
        "금액": st.column_config.NumberColumn(format="localized"),
    },
)
st.markdown(f"### 견적금액  {won(quote_amount)} 원  <small>(VAT 별도)</small>", unsafe_allow_html=True)

# ── 4. 예측 ──────────────────────────────────────────────────────────
st.subheader("4. 원가·납기 예측")
if st.button("예측 실행", type="primary", disabled=ss.confirmed):
    ss.predicted = True

if not ss.predicted:
    st.info("견적 내역을 채운 뒤 「예측 실행」을 누르세요.")
else:
    # 시안용 가짜 예측: 양식 산출 원가에 고정 비율을 곱한다.
    cost_pred = formula_cost * 0.857
    cost_low, cost_high = cost_pred * 0.95, cost_pred * 1.075
    days_pred, days_low, days_high = 212, 201, 231
    margin = (quote_amount - cost_pred) / quote_amount if quote_amount else 0
    margin_low = (quote_amount - cost_high) / quote_amount if quote_amount else 0
    over = days_pred - requested

    k1, k2, k3, k4 = st.columns(4)
    k1.metric("양식 산출 원가", f"{formula_cost / 1e6:,.1f} 백만", help="견적 내역의 합계(이윤·공과잡비 전) × 대수")
    k2.metric(
        "AI 예측 원가",
        f"{cost_pred / 1e6:,.1f} 백만",
        f"{(cost_pred - formula_cost) / formula_cost:+.1%} (양식 산출 대비)",
        delta_color="inverse",
    )
    k3.metric("예상 마진", f"{margin:.1%}", f"목표 10% 대비 {margin - 0.10:+.1%}p")
    k4.metric("예상 소요일수", f"{days_pred}일", f"요청 {requested}일 대비 {over:+d}일", delta_color="inverse")
    st.caption(
        f"예측 범위 — 원가 {cost_low / 1e6:,.0f}–{cost_high / 1e6:,.0f} 백만 원, "
        f"소요일수 {days_low}–{days_high}일. 과거 10건 중 8건이 이 범위 안에 들었습니다. "
        f"범위 상한 기준 마진은 {margin_low:.1%}입니다."
    )

    g1, g2, g3 = st.columns(3)
    g1.success("**수익성 · 정상**  \n예상 마진이 목표 이상입니다.")
    if over > 0:
        g2.warning(f"**납기 · 주의**  \n예측이 요청 납기보다 {over}일 깁니다.")
    else:
        g2.success("**납기 · 정상**  \n요청 납기 안에 들어옵니다.")
    g3.success("**산출 괴리 · 정상**  \nAI 예측과 양식 산출의 차이가 15% 이내입니다.")

    f1, f2 = st.columns(2)
    with f1:
        st.markdown("**원가에 영향을 준 요인**")
        st.dataframe(
            pd.DataFrame(
                [
                    ["재료비", "272.9 백만", 0.21],
                    ["총 대수", "12대", -0.06],
                    ["총 공수", "510 M/D", 0.05],
                    ["사급품", "있음", -0.04],
                    ["주 설비유형", "AGV", 0.02],
                ],
                columns=["요인", "값", "원가 영향"],
            ),
            hide_index=True,
            width="stretch",
            column_config={"원가 영향": st.column_config.NumberColumn(format="percent")},
        )
    with f2:
        st.markdown("**소요일수에 영향을 준 요인**")
        st.dataframe(
            pd.DataFrame(
                [
                    ["총 공수", "510 M/D", 14],
                    ["품목 종 수", "3종", 6],
                    ["설치", "국내", -5],
                    ["전장·제어", "제외", -4],
                    ["BOM", "없음", 0],
                ],
                columns=["요인", "값", "일수 영향"],
            ),
            hide_index=True,
            width="stretch",
            column_config={"일수 영향": st.column_config.NumberColumn(format="%+d 일")},
        )

    st.markdown("**유사 프로젝트**")
    st.dataframe(
        pd.DataFrame(
            [
                ["가상", "SYN-0142", "가상 사료/물류 AGV #142", 0.87, 310_000_000, 270_000_000, 188, "설비유형, 평균 면적"],
                ["가상", "SYN-0057", "가상 자동차 AGV #57", 0.81, 520_000_000, 455_000_000, 224, "설비유형, 총 대수"],
                ["가상", "SYN-0233", "가상 사료/물류 AGV #233", 0.78, 398_000_000, 341_000_000, 205, "산업군, 양식 산출 원가"],
                ["가상", "SYN-0019", "가상 2차전지 AGV #19", 0.74, 275_000_000, 248_000_000, 171, "설비유형, 적재중량"],
                ["가상", "SYN-0201", "가상 자동차 Conveyor #201", 0.66, 430_000_000, 352_000_000, 196, "양식 산출 원가, 총 공수"],
            ],
            columns=["구분", "프로젝트ID", "공사명", "유사도", "견적금액", "정산 원가", "실제 소요일수", "가까운 점"],
        ),
        hide_index=True,
        width="stretch",
        column_config={
            "유사도": st.column_config.ProgressColumn(min_value=0, max_value=1, format="%.2f"),
            "견적금액": st.column_config.NumberColumn(format="localized"),
            "정산 원가": st.column_config.NumberColumn(format="localized"),
        },
    )

# ── 5. 확정·출력 ─────────────────────────────────────────────────────
st.subheader("5. 확정과 출력")
d1, d2, d3 = st.columns(3)
d1.number_input(
    "납품기한 (발주 후 일수)",
    value=212 if ss.predicted else int(requested),
    step=5,
    disabled=ss.confirmed,
    help="예측 소요일수를 기본값으로 제안합니다. 담당자가 고칩니다.",
)
d2.number_input("견적유효기간 (제출 후 일수)", value=30, disabled=ss.confirmed)
who = d3.text_input("확정 담당자", "", placeholder="이름", disabled=ss.confirmed)
st.text_area(
    "특기사항",
    "1) 견적이외의 항목제외\n2) 전장, 제어 공사 제외\n3) 사급품: 구동유닛, 케스타, 배터리, 센서류, 엑추에이터, 세이프티범퍼",
    disabled=ss.confirmed,
)

b1, b2, b3, b4 = st.columns(4)
b1.button("임시 저장", disabled=ss.confirmed, width="stretch")
if b2.button("확정", type="primary", disabled=ss.confirmed or not who, width="stretch"):
    ss.confirmed = True
    st.rerun()
b3.button("견적서 엑셀 (고객 제출용)", disabled=not ss.confirmed, width="stretch")
b4.button("견적서 엑셀 (사내용)", disabled=not ss.confirmed, width="stretch")

if ss.confirmed:
    st.success("확정되었습니다. 이 견적은 더 고칠 수 없습니다. 고치려면 새 버전을 만드세요.")
    if st.button("새 버전 만들기"):
        ss.confirmed = False
        st.rerun()
else:
    st.caption("확정해야 엑셀을 출력할 수 있습니다. 확정하려면 담당자 이름을 적으세요.")
