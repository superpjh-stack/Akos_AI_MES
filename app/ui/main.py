"""화면 시작점. 실행: .venv/bin/streamlit run app/ui/main.py"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # streamlit run은 프로젝트 폴더를 경로에 넣지 않는다

import streamlit as st  # noqa: E402

VIEWS = Path(__file__).parent / "views"

st.set_page_config(page_title="아코스 견적자동화 AI", layout="wide")
pages = [
    st.Page(VIEWS / "quote_edit.py", title="견적 작성", url_path="quote", default=True),
    st.Page(VIEWS / "quote_list.py", title="견적 목록", url_path="quotes"),
    st.Page(VIEWS / "projects.py", title="프로젝트 데이터", url_path="projects"),
    st.Page(VIEWS / "profitability.py", title="수익성 현황", url_path="profitability"),
    st.Page(VIEWS / "models.py", title="모델 관리", url_path="models"),
]
st.navigation(pages).run()
