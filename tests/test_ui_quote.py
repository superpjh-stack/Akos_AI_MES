"""견적 작성 화면. 화면 스크립트를 실제로 돌려 버튼을 누르고 결과를 본다 (API는 테스트 DB에 연결)."""

import warnings

import pytest
from streamlit.testing.v1 import AppTest

from app import config
from app.synth.generate import load_synthetic
from app.ui import api
from tests import nonghyup

warnings.filterwarnings("ignore")
PAGE = str(config.ROOT / "app" / "ui" / "views" / "quote_edit.py")


@pytest.fixture
def ui(client):
    api.use_client(client)
    yield client
    api.use_client(None)


def run(**state) -> AppTest:
    at = AppTest.from_file(PAGE, default_timeout=60)
    for k, v in state.items():
        at.session_state[k] = v
    at.run()
    assert not at.exception, [e.value for e in at.exception]
    return at


def button(at, label):
    return next(b for b in at.button if b.label == label)


def summary(at):
    """품목 요약 표. (내역 편집 표도 dataframe으로 잡히므로 열 이름으로 찾는다)"""
    return next(d.value for d in at.dataframe if "품목 단가" in d.value.columns)


def metrics(at):
    return {m.label: m.value for m in at.metric}


def test_start_new_quote_from_form(ui):
    at = run()
    assert "예측 모델 없음" in at.info[0].value and at.subheader[0].value == "새 견적 시작"
    at.text_input[0].set_value("시험 프로젝트")
    at.text_input[1].set_value("시험 고객")
    at.button[0].click().run()
    assert not at.exception
    assert at.subheader[0].value == "1. 견적 조건" and "· 1판 · 작성 중" in at.markdown[0].value
    assert any("품목이 없습니다" in i.value for i in at.info)
    assert ui.get("/api/quotes").json()[0]["name"] == "시험 프로젝트"
    button(at, "＋ 품목 추가").click().run()
    assert not at.exception and at.tabs[0].label == "품목 1"


def test_new_quote_form_reports_missing_name(ui):
    at = run()
    at.button[0].click().run()
    assert "프로젝트 정보가 빠졌습니다" in at.error[0].value and at.subheader[0].value == "새 견적 시작"


def test_open_quote_shows_amounts_from_engine(ui):
    q = ui.post("/api/quotes", json=nonghyup.api_body()).json()
    at = run(open_quote_id=q["id"])
    assert [t.label for t in at.tabs] == ["벌크 AGV (호퍼 3톤)", "완제품 AGV", "마이크로징 AGV"]
    assert any("견적금액  460,000,000 원" in m.value for m in at.markdown)
    table = summary(at)
    assert list(table["품목 단가"]) == [40_432_000, 35_280_000, 38_144_000] and list(table["금액"])[0] == 242_592_000
    assert any("견적 내역을 채운 뒤" in i.value for i in at.info)
    assert button(at, "확정").disabled  # 담당자 이름이 없으면 확정할 수 없다
    assert not [b for b in at.get("download_button")]  # 확정 전에는 출력 버튼이 없다


def test_predict_confirm_and_export(ui, db):
    load_synthetic(db, count=60)
    ui.post("/api/models/train", json={})
    q = ui.post("/api/quotes", json=nonghyup.api_body()).json()
    at = run(open_quote_id=q["id"])
    assert "가상 데이터 학습 모델 v1" in at.warning[0].value and "참고용" in at.warning[0].value

    button(at, "예측 실행").click().run()
    assert not at.exception, [e.value for e in at.exception]
    m = metrics(at)
    assert m["양식 산출 원가"] == "410.7 백만" and m["AI 예측 원가"].endswith("백만") and m["예상 소요일수"].endswith("일")
    assert any("가상 데이터가 섞인 모델" in c.value for c in at.caption)
    assert any("BOM 없이 예측" in c.value for c in at.caption)
    grades = [x.value for x in list(at.success) + list(at.warning) + list(at.error) if "수익성 ·" in x.value or "납기 ·" in x.value or "산출 괴리 ·" in x.value]
    assert len(grades) == 3
    similar = at.dataframe[-1].value
    assert len(similar) == 5 and set(similar["구분"]) == {"가상"}
    assert len(at.dataframe[-3].value) == 5 and len(at.dataframe[-2].value) == 5  # 영향요인 원가·소요일수

    at.text_input[-1].set_value("홍길동").run()
    confirm = button(at, "확정")
    if confirm.disabled:  # 위험 등급이면 확인란을 체크해야 한다
        for box in at.checkbox:
            box.check()
        at.run()
    button(at, "확정").click().run()
    assert not at.exception, [e.value for e in at.exception]
    assert any("확정된 견적입니다" in s.value for s in at.success) and "· 확정 · 확정자 홍길동" in at.markdown[0].value
    saved = ui.get(f"/api/quotes/{q['id']}").json()
    assert saved["status"] == "confirmed" and saved["confirmed_by"] == "홍길동" and saved["prediction"] is not None
    assert saved["delivery_days"] == saved["prediction"]["days"]["pred"] or saved["delivery_days"] == 200
    downloads = at.get("download_button")
    assert [d.label for d in downloads] == ["견적서 엑셀 (고객 제출용)", "견적서 엑셀 (사내용 · 예측 리포트 포함)"]
    assert all(w.disabled for w in at.text_input) and not [b for b in at.button if b.label in ("확정", "임시 저장", "예측 실행")]

    button(at, "새 버전 만들기").click().run()
    assert not at.exception and "· 2판 · 작성 중" in at.markdown[0].value


def test_confirm_without_prediction_needs_acknowledgement(ui):
    q = ui.post("/api/quotes", json=nonghyup.api_body()).json()
    at = run(open_quote_id=q["id"])
    at.text_input[-1].set_value("홍길동").run()
    assert button(at, "확정").disabled and at.checkbox[0].label == "예측 없이(또는 이전 내역의 예측으로) 확정합니다."
    at.checkbox[0].check().run()
    button(at, "확정").click().run()
    assert not at.exception and ui.get(f"/api/quotes/{q['id']}").json()["status"] == "confirmed"
    assert any("예측 없이 확정했습니다" in i.value for i in at.info)


def test_predict_without_model_explains_and_shows_similar(ui, db):
    load_synthetic(db, count=20)
    q = ui.post("/api/quotes", json=nonghyup.api_body()).json()
    at = run(open_quote_id=q["id"])
    button(at, "예측 실행").click().run()
    assert any("운영 중인 예측 모델이 없습니다" in e.value for e in at.error)
    assert len(at.dataframe[-1].value) == 5 and "유사도" in at.dataframe[-1].value.columns


def test_suggest_and_delete_item(ui, db):
    load_synthetic(db, count=40)
    q = ui.post("/api/quotes", json=nonghyup.api_body()).json()
    at = run(open_quote_id=q["id"])
    button(at, "＋ 품목 추가").click().run()
    assert len(at.tabs) == 4
    suggest = [b for b in at.button if b.label == "비슷한 과거 품목에서 내역 제안받기"][-1]
    suggest.click().run()
    assert not at.exception, [e.value for e in at.exception]
    assert any("제안 기준:" in c.value and "가상" in c.value for c in at.caption)
    assert len(summary(at)) == 4 and summary(at)["금액"].iloc[3] > 0  # 제안 내역으로 금액이 계산된다
    [b for b in at.button if b.label == "이 품목 삭제"][-1].click().run()
    assert len(at.tabs) == 3 and any("견적금액  460,000,000 원" in m.value for m in at.markdown)
