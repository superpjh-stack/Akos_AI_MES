import warnings
from io import BytesIO
from urllib.parse import unquote

import pytest
from openpyxl import load_workbook

from app.export.quote_xlsx import SYNTHETIC_NOTICE, korean_amount
from app.synth.generate import load_synthetic
from tests import nonghyup

warnings.filterwarnings("ignore")


def cells(ws):
    return [c for row in ws.iter_rows() for c in row if c.value is not None]


def texts(wb):
    return " | ".join(str(c.value) for ws in wb.worksheets for c in cells(ws))


def row_of(ws, label, column=None):
    """label이 있는 행의 숫자 값들."""
    for row in ws.iter_rows():
        values = [c.value for c in row]
        if any(isinstance(v, str) and v.replace(" ", "") == label.replace(" ", "") for v in values):
            return [v for v in values if isinstance(v, (int, float))]
    raise AssertionError(f"{ws.title}에 '{label}' 행이 없습니다")


def rows_of(ws, label):
    out = []
    for row in ws.iter_rows():
        values = [c.value for c in row]
        if any(isinstance(v, str) and v.replace(" ", "") == label.replace(" ", "") for v in values):
            out.append([v for v in values if isinstance(v, (int, float))])
    return out


def confirmed_quote(client, predict=False, **changes):
    q = client.post("/api/quotes", json=nonghyup.api_body() | changes).json()
    if predict:
        assert client.post(f"/api/quotes/{q['id']}/predict").status_code == 200
    client.post(f"/api/quotes/{q['id']}/confirm", json={"confirmed_by": "홍길동"})
    return q["id"]


def download(client, quote_id, internal=False):
    r = client.get(f"/api/quotes/{quote_id}/export", params={"internal": str(internal).lower()})
    assert r.status_code == 200, r.text
    return unquote(r.headers["content-disposition"]), load_workbook(BytesIO(r.content))


def test_korean_amount():
    assert korean_amount(460_000_000) == "사억육천만"
    assert korean_amount(40_432_000) == "사천사십삼만이천"
    assert korean_amount(100_000_000) == "일억" and korean_amount(10_000_000) == "천만" and korean_amount(1_110) == "천백십"
    assert korean_amount(0) == "영" and korean_amount(120_005) == "십이만오"


def test_unconfirmed_quote_is_not_exported(client):
    q = client.post("/api/quotes", json=nonghyup.api_body()).json()
    r = client.get(f"/api/quotes/{q['id']}/export")
    assert r.status_code == 409 and r.json()["error"]["code"] == "quote_not_confirmed"


def test_customer_file_matches_original_quote(client):
    name, wb = download(client, confirmed_quote(client))
    assert "견적서_농협 사료 AGV_v1_" in name and name.endswith(".xlsx") and "사내용" not in name
    assert wb.sheetnames == ["표지", "공사견적서", "집계표1", "집계표2", "집계표3"]
    assert "농협 사료 AGV 제작 조립" in texts(wb) and "㈜ 아코스" in texts(wb)

    s = wb["공사견적서"]
    assert row_of(s, "벌크 AGV (호퍼 3톤)") == [6, 40_432_000, 242_592_000]
    assert row_of(s, "완제품 AGV") == [4, 35_280_000, 141_120_000]
    assert row_of(s, "마이크로징 AGV") == [2, 38_144_000, 76_288_000]
    assert row_of(s, "합 계 (원)") == [460_000_000]
    summary = texts(wb)
    assert "사억육천만  원정 ₩460,000,000" in summary and "VAT 별도" in summary
    assert "발주후 200일" in summary and "제출후 30일" in summary and "2)전장, 제어 공사 제외" in summary

    expected = [
        (26_000_000, 9_700_000, 400_000, 36_100_000, 2_527_000, 1_805_000, 40_432_000),
        (19_800_000, 11_300_000, 400_000, 31_500_000, 2_205_000, 1_575_000, 35_280_000),
        (18_857_143, 14_800_000, 400_000, 34_057_143, 2_384_000, 1_702_857, 38_144_000),
    ]
    for i, (material, labor, transport, subtotal, profit, overhead, price) in enumerate(expected, start=1):
        ws = wb[f"집계표{i}"]
        subtotals = [r[-1] for r in rows_of(ws, "소 계")]
        assert subtotals == [material, 0, labor, transport, 0]
        totals = [r for r in rows_of(ws, "합 계") if r]  # 열 제목의 "합  계"는 뺀다
        assert totals[0][-1] == subtotal and totals[1][-1] == price and totals[0][0] == 6
        assert row_of(ws, "기업이윤") == [7, 7, profit] and row_of(ws, "공과잡비") == [5, overhead]
        assert row_of(ws, "안전관리비") == [2.66]  # 요율만 찍고 금액은 비운다 (원본과 같다)
        assert sum(1 for c in cells(ws) if c.value == "견적제외") == 4
    assert row_of(wb["집계표1"], "FRAME PART") == [1, 8_750_000, 8_750_000]
    assert row_of(wb["집계표1"], "설계 인건비 (기구)") == [8, 300_000, 2_400_000]
    assert not any(isinstance(c.value, str) and c.value.startswith("=") for ws in wb.worksheets for c in cells(ws))  # 계산식 없음


def test_customer_file_never_contains_predictions(client, db):
    load_synthetic(db, count=60)
    client.post("/api/models/train", json={})
    qid = confirmed_quote(client, predict=True)
    _, customer = download(client, qid)
    text = texts(customer)
    assert "원가·납기 리포트" not in customer.sheetnames
    for word in ("예측", "마진", "유사", "가상", "SYN-", "리스크", "사내용"):
        assert word not in text


def test_internal_file_has_labelled_report(client, db):
    load_synthetic(db, count=60)
    client.post("/api/models/train", json={})
    qid = confirmed_quote(client, predict=True)
    prediction = client.get(f"/api/quotes/{qid}").json()["prediction"]
    name, wb = download(client, qid, internal=True)
    assert name.endswith("_사내용.xlsx") and wb.sheetnames[-1] == "원가·납기 리포트"
    ws = wb["원가·납기 리포트"]
    text = " | ".join(str(c.value) for c in cells(ws))
    assert ws["A1"].value == "사내용 — 고객 제출 금지" and SYNTHETIC_NOTICE in text
    assert "실제 0건 / 가상 60건" in text and "테스트 관리자 (test-admin)" in text
    assert row_of(ws, "예측 원가")[:1] == [prediction["cost"]["pred"]] and row_of(ws, "양식 산출 원가") == [410_714_286]
    assert row_of(ws, "예측 소요일수")[0] == prediction["days"]["pred"]
    codes = [s["project_code"] for s in prediction["similar"]]
    assert all(code in text for code in codes) and text.count("가상") >= 5 + 2  # 유사 프로젝트 5건 모두 '가상' 표시
    assert all(f["label"] in text for f in prediction["factors"]["cost"])
    assert row_of(wb["공사견적서"], "합 계 (원)") == [460_000_000]


def test_internal_file_without_prediction_and_with_nego(client):
    qid = confirmed_quote(client, nego_amount=10_000_000)
    _, wb = download(client, qid, internal=True)
    assert "예측 없음" in " | ".join(str(c.value) for c in cells(wb["원가·납기 리포트"]))
    s = wb["공사견적서"]
    assert row_of(s, "NEGO") == [-10_000_000] and row_of(s, "합 계 (원)") == [450_000_000]
    assert "사억오천만  원정 ₩450,000,000" in texts(wb)


def test_export_uses_frozen_numbers_after_revision(client):
    qid = confirmed_quote(client)
    v2 = client.post(f"/api/quotes/{qid}/revise").json()
    body = nonghyup.api_body()
    body["items"] = body["items"][:1]
    client.put(f"/api/quotes/{v2['id']}", json=body)
    _, wb = download(client, qid)
    assert wb.sheetnames == ["표지", "공사견적서", "집계표1", "집계표2", "집계표3"]
    assert row_of(wb["공사견적서"], "합 계 (원)") == [460_000_000]


def test_synthetic_quote_and_user_text_are_identified_in_workbook(client, db):
    from sqlalchemy import select
    from app.db.models import Quote

    load_synthetic(db, count=1)
    synthetic = db.scalar(select(Quote).where(Quote.is_synthetic))
    _, wb = download(client, synthetic.id)
    assert wb['표지']['A22'].value == '가상 데이터 · 참고용 견적'

    quote_id = confirmed_quote(client, cover_title='=1+1')
    _, wb = download(client, quote_id)
    title = wb['표지']['A10']
    assert title.value == '=1+1' and title.data_type == 's'
