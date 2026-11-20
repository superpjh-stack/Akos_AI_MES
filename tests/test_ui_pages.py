"""견적 목록, 프로젝트 데이터 화면."""

import warnings
from datetime import date

import pytest
from streamlit.testing.v1 import AppTest

from app import config
from app.ingest.standard import build_template
from app.synth.generate import load_synthetic
from app.ui import api
from tests import nonghyup

warnings.filterwarnings("ignore")
VIEWS = config.ROOT / "app" / "ui" / "views"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@pytest.fixture
def ui(client):
    api.use_client(client)
    yield client
    api.use_client(None)


def run(page: str, **state) -> AppTest:
    at = AppTest.from_file(str(VIEWS / page), default_timeout=60)
    for k, v in state.items():
        at.session_state[k] = v
    at.run()
    assert not at.exception, [e.value for e in at.exception]
    return at


def button(at, label):
    return next(b for b in at.button if b.label == label)


def test_quote_list_empty_and_filters(ui, db):
    assert "조건에 맞는 견적이 없습니다" in run("quote_list.py").info[0].value
    load_synthetic(db, count=20)
    draft = ui.post("/api/quotes", json=nonghyup.api_body()).json()
    at = run("quote_list.py")
    table = at.dataframe[0].value
    assert len(table) == 1 and table.iloc[0]["공사명"] == "농협 사료 AGV" and table.iloc[0]["상태"] == "작성 중" and table.iloc[0]["구분"] == "실제"
    assert {m.label: m.value for m in at.metric}["견적금액"] == "460,000,000"
    at.checkbox[0].check().run()  # 가상 프로젝트 포함
    assert len(at.dataframe[0].value) == 21 and set(at.dataframe[0].value["구분"]) == {"실제", "가상"}
    at.radio[0].set_value("확정").run()
    assert len(at.dataframe[0].value) == 20  # 가상 견적은 모두 확정 상태다
    at.checkbox[0].uncheck().run()
    assert "조건에 맞는 견적이 없습니다" in at.info[0].value
    assert draft["status"] == "draft"


def test_quote_list_open_delete_and_downloads(ui):
    first = ui.post("/api/quotes", json=nonghyup.api_body()).json()
    second = ui.post("/api/quotes", json=nonghyup.api_body() | {"project": nonghyup.api_body()["project"] | {"name": "둘째 견적"}}).json()
    ui.post(f"/api/quotes/{first['id']}/confirm", json={"confirmed_by": "홍길동"})

    at = run("quote_list.py", quote={"old": True}, quote_id=999)
    assert at.selectbox[0].value.startswith(second["project"]["project_code"])  # 최근 견적이 먼저
    button(at, "열기").click().run()
    assert at.session_state["open_quote_id"] == second["id"] and "quote" not in at.session_state  # 이전에 열려 있던 견적은 비운다
    button(at, "초안 삭제").click().run()
    assert not at.exception and len(at.dataframe[0].value) == 1
    assert [d.label for d in at.get("download_button")] == ["엑셀 (고객 제출용)", "엑셀 (사내용)"]
    button(at, "새 버전 만들기").click().run()
    quotes = ui.get("/api/quotes").json()
    assert [q["version"] for q in quotes] == [2, 1] and at.session_state["open_quote_id"] == quotes[0]["id"]


def test_projects_list_and_detail(ui, db):
    assert "조건에 맞는 프로젝트가 없습니다" in " ".join(i.value for i in run("projects.py").info)
    load_synthetic(db, count=30)
    ui.post("/api/ingest/standard", files={"file": ("t.xlsx", build_template(), XLSX)})
    at = run("projects.py")
    assert "실제 1건 / 가상 30건" in at.caption[0].value
    table = at.dataframe[0].value
    assert len(table) == 1 and table.iloc[0]["프로젝트ID"] == "EX-0001" and table.iloc[0]["학습 사용"] == "예"
    texts = " ".join(m.value for m in at.markdown)
    assert "**BOM** · 1행" in texts and "**정산 (정답값)**" in texts
    assert any(len(d.value) == 6 and "정산 원가" in list(d.value["항목"]) for d in at.dataframe)
    at.selectbox[0].set_value("전체").run()  # 구분: 전체
    assert len(at.dataframe[0].value) == 31 and set(at.dataframe[0].value["구분"]) == {"실제", "가상"}
    at.selectbox[3].set_value("AGV").run()  # 주 설비유형
    assert set(at.dataframe[0].value["주 설비유형"]) == {"AGV"}


def test_settlement_form_makes_project_learnable(ui):
    q = ui.post("/api/quotes", json=nonghyup.api_body()).json()
    ui.post(f"/api/quotes/{q['id']}/confirm", json={"confirmed_by": "홍길동"})
    at = run("projects.py")
    assert "학습에서 빠진 실제 프로젝트 1건" in at.caption[0].value

    def submit():
        next(b for b in at.button if b.label == "정산 저장").click().run()
        assert not at.exception, [e.value for e in at.exception]

    submit()
    assert any("납품일을 넣어야 합니다" in e.value for e in at.error)
    numbers = {n.label: n for n in at.number_input}
    numbers["재료비 (원)"].set_value(260_000_000)
    numbers["노무비 (원)"].set_value(40_000_000)
    numbers["설계비 (원)"].set_value(38_000_000)
    dates = {d.label: d for d in at.date_input}
    dates["납품일"].set_value(date(2027, 1, 20))
    submit()
    assert any("수주일이 없습니다" in e.value for e in at.error)  # 수주일 없이는 소요일수를 알 수 없다
    {d.label: d for d in at.date_input}["수주일"].set_value(date(2026, 6, 22))
    submit()
    assert any("정산 원가 338,000,000원, 실제 소요일수 212일" in s.value for s in at.success)
    assert any("이제 학습에 쓰입니다" in i.value and "실제 프로젝트 1건" in i.value and "실제 10건이 되면" in i.value for i in at.info)
    detail = ui.get(f"/api/projects/{q['project_id']}").json()
    assert detail["status"] == "done" and detail["learnable"] is True and detail["settlement"]["actual_cost"] == 338_000_000
