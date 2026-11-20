"""화면 공통 부품: 모델 표시, 금액 표기, 등급 표시."""

import streamlit as st

from app.ui import api

GRADE_BOX = {"정상": st.success, "주의": st.warning, "위험": st.error, "판단 불가": st.info}
NOTICE = "가상 데이터로 낸 지표는 학습 절차가 동작하는지 확인한 것입니다. 사업계획서 성능 목표의 달성 여부를 뜻하지 않습니다."


def won(value) -> str:
    return "-" if value is None else f"{round(value):,}"


def million(value) -> str:
    return "-" if value is None else f"{value / 1e6:,.1f} 백만"


def kind(is_synthetic: bool) -> str:
    return "가상" if is_synthetic else "실제"


def model_text(model: dict | None) -> tuple[str, str]:
    """(문구, 종류). 종류는 none / warn / ok."""
    if not model:
        return "예측 모델 없음 · 모델 관리에서 학습을 실행하세요", "none"
    counts = f"가상 {model['n_synthetic']}건 / 실제 {model['n_real']}건"
    if model["data_stage"] == "synthetic":
        return f"**가상 데이터 학습 모델 v{model['version']}** · {counts} · 예측은 참고용입니다", "warn"
    if model["data_stage"] == "mixed":
        return f"**혼합 학습 모델(참고용) v{model['version']}** · {counts}", "warn"
    return f"**실데이터 학습 모델 v{model['version']}** · 실제 {model['n_real']}건", "ok"


def model_badge(container=None) -> dict | None:
    """운영 모델이 무엇으로 학습됐는지 항상 보여준다."""
    target = container or st
    try:
        model = api.get("/health")["model"]
    except api.ApiError as e:
        target.error(e.message)
        return None
    text, level = model_text(model)
    {"none": target.info, "warn": target.warning, "ok": target.success}[level](text, icon="⚠️" if level == "warn" else None)
    return model


def show_error(e: api.ApiError) -> None:
    st.error(e.message)
    if e.details:
        st.dataframe(e.details, hide_index=True, width="stretch")
