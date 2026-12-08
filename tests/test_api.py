import copy
import json
import warnings

import pytest

from app import config
from app.ingest.standard import build_template
from app.synth.generate import load_synthetic
from tests import nonghyup
from tests.test_ingest_acos import small_bom, small_budget

warnings.filterwarnings("ignore")
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def err(response):
    return response.status_code, response.json()["error"]["code"]


def new_quote(client, **changes):
    r = client.post("/api/quotes", json=nonghyup.api_body() | changes)
    assert r.status_code == 200, r.text
    return r.json()


def test_health_codes_settings(client):
    assert client.get("/api/health").json()["model"] is None
    assert "AGV" in client.get("/api/codes").json()["equipment_type"]
    s = client.get("/api/settings").json()
    assert s["profit_rate"] == 0.07 and s["target_margin"] == 0.10 and s["company"]["name"] == "㈜ 아코스"
    s = client.put("/api/settings", json={"target_margin": 0.12, "baseline_quote_minutes": 240, "company": {"contact": "영업 담당"}}).json()
    assert s["target_margin"] == 0.12 and s["baseline_quote_minutes"] == 240 and s["company"]["contact"] == "영업 담당"
    assert err(client.put("/api/settings", json={"profit_rate": 7})) == (400, "validation")
    assert err(client.put("/api/settings", json={"nope": 1})) == (400, "validation")


def test_calculate_without_saving(client):
    r = client.post("/api/quotes/calculate", json=nonghyup.api_body()).json()
    assert r["total_amount"] == 460_000_000 and r["formula_cost"] == 410_714_286
    assert [i["unit_price"] for i in r["items"]] == [40_432_000, 35_280_000, 38_144_000]
    assert client.get("/api/quotes").json() == []
    bad = nonghyup.api_body()
    bad["items"][0]["lines"][0]["category"] = "기타"
    assert err(client.post("/api/quotes/calculate", json=bad)) == (400, "validation")


def test_create_save_and_reload_quote(client):
    q = new_quote(client)
    assert q["status"] == "draft" and q["version"] == 1 and q["is_synthetic"] is False and q["started_at"]
    assert q["totals"]["total_amount"] == 460_000_000 and q["project"]["project_code"].startswith("Q-")
    assert [i["calc"]["unit_price"] for i in q["items"]] == [40_432_000, 35_280_000, 38_144_000]
    assert q["prediction"] is None and q["bom"]["rows"] == 0

    body = nonghyup.api_body() | {"nego_amount": 10_000_000, "profit_rate": 0.08}
    body["items"] = body["items"][:2]  # 품목 하나를 뺀다
    body["items"][0]["quantity"] = 5
    saved = client.put(f"/api/quotes/{q['id']}", json=body).json()
    assert len(saved["items"]) == 2 and saved["items"][0]["quantity"] == 5 and saved["profit_rate"] == 0.08
    again = client.get(f"/api/quotes/{q['id']}").json()
    assert again["totals"] == saved["totals"] and again["totals"]["nego_amount"] == 10_000_000
    listed = client.get("/api/quotes").json()
    assert len(listed) == 1 and listed[0]["total_amount"] == saved["totals"]["total_amount"] and listed[0]["risk"] is None

    assert err(client.post("/api/quotes", json={"project": {"name": "이름만"}})) == (400, "validation")
    assert err(client.get("/api/quotes/999999")) == (404, "not_found")


def test_confirm_locks_quote_and_gates_export(client):
    q = new_quote(client)
    qid = q["id"]
    assert err(client.get(f"/api/quotes/{qid}/export")) == (409, "quote_not_confirmed")  # 확정 전에는 출력되지 않는다
    assert err(client.post(f"/api/quotes/{qid}/confirm", json={"confirmed_by": "  "})) == (400, "validation")
    done = client.post(f"/api/quotes/{qid}/confirm", json={"confirmed_by": "홍길동"}).json()
    assert done["status"] == "confirmed" and done["confirmed_by"] == "테스트 관리자 (test-admin)" and done["minutes"] is not None
    assert done["totals"]["total_amount"] == 460_000_000
    assert err(client.put(f"/api/quotes/{qid}", json=nonghyup.api_body())) == (409, "quote_confirmed")
    assert err(client.post(f"/api/quotes/{qid}/confirm", json={"confirmed_by": "홍길동"})) == (409, "quote_confirmed")
    assert err(client.delete(f"/api/quotes/{qid}")) == (409, "quote_confirmed")
    assert err(client.delete(f"/api/projects/{q['project_id']}")) == (409, "quote_confirmed")


def test_revision_does_not_change_confirmed_numbers(client):
    q = new_quote(client)
    client.post(f"/api/quotes/{q['id']}/confirm", json={"confirmed_by": "홍길동"})
    assert err(client.post(f"/api/quotes/{q['id']}/revise").json() and client.post("/api/quotes/0/revise")) == (404, "not_found")
    v2 = [x for x in client.get("/api/quotes").json() if x["version"] == 2][0]
    assert v2["status"] == "draft" and v2["total_amount"] == 460_000_000 and v2["project_id"] == q["project_id"]
    body = nonghyup.api_body()
    body["items"] = body["items"][:1]
    body["items"][0]["quantity"] = 1
    changed = client.put(f"/api/quotes/{v2['id']}", json=body).json()
    assert changed["totals"]["total_amount"] == 40_432_000
    v1 = client.get(f"/api/quotes/{q['id']}").json()  # 확정한 1판은 그대로다
    assert v1["totals"]["total_amount"] == 460_000_000 and len(v1["items"]) == 3 and v1["items"][0]["quantity"] == 6
    assert err(client.post(f"/api/quotes/{v2['id']}/revise")) == (409, "quote_not_confirmed")
    assert client.delete(f"/api/quotes/{v2['id']}").json() == {"deleted": True}


def test_prediction_flow(client, db):
    q = new_quote(client)
    qid = q["id"]
    assert err(client.post(f"/api/quotes/{qid}/predict")) == (409, "no_active_model")
    assert client.get(f"/api/quotes/{qid}/similar").json() == []  # 과거 프로젝트가 아직 없다
    assert err(client.post("/api/models/train", json={})) == (409, "not_enough_data")

    load_synthetic(db, count=60)
    model = client.post("/api/models/train", json={}).json()
    assert model["version"] == 1 and model["is_active"] and model["data_stage"] == "synthetic" and "가상 데이터" in model["notice"]
    assert {v["verdict"] for v in model["judgement"].values()} == {"가상 기준"}

    p = client.post(f"/api/quotes/{qid}/predict").json()
    assert p["model"]["data_stage"] == "synthetic" and p["model"]["n_synthetic"] == 60 and p["bom_used"] is False
    assert p["formula"] == {"cost": 410_714_286, "quote_amount": 460_000_000}
    assert p["cost"]["low"] <= p["cost"]["pred"] <= p["cost"]["high"] and p["days"]["requested"] == 200
    assert p["margin"]["expected"] == pytest.approx((460_000_000 - p["cost"]["pred"]) / 460_000_000) and p["margin"]["target"] == 0.10
    assert p["risk"]["overall"] in ("정상", "주의", "위험") and set(p["risk"]["reasons"]) == {"profit", "delivery", "gap"}
    assert len(p["factors"]["cost"]) == 5 and len(p["factors"]["days"]) == 5
    assert len(p["similar"]) == 5 and all(s["is_synthetic"] for s in p["similar"])

    loaded = client.get(f"/api/quotes/{qid}").json()
    assert loaded["prediction"]["cost"] == p["cost"] and loaded["prediction_stale"] is False
    body = nonghyup.api_body()
    body["items"][0]["quantity"] = 8
    assert client.put(f"/api/quotes/{qid}", json=body).json()["prediction_stale"] is True  # 내역이 바뀌면 다시 예측해야 한다
    row = client.get("/api/quotes").json()[0]
    assert row["cost_pred"] == p["cost"]["pred"] and row["risk"] == p["risk"]["overall"]
    assert len(client.get(f"/api/quotes/{qid}/similar?limit=3").json()) == 3
    assert client.get("/api/health").json()["model"]["version"] == 1


def test_suggest_lines_and_bom_upload(client, db):
    load_synthetic(db, count=40)
    q = new_quote(client)
    s = client.post(f"/api/quotes/{q['id']}/suggest-lines", json={"equipment_type": "AGV", "width_mm": 2000, "length_mm": 3800, "payload_ton": 2.5, "quantity": 4}).json()
    assert s["basis"]["is_synthetic"] is True and s["lines"]  # 자기 프로젝트는 기준에서 뺀다
    assert client.post(f"/api/quotes/{q['id']}/suggest-lines", json={"equipment_type": "기타"}).json() == {"lines": [], "basis": None}

    files = {"file": ("bom.xlsx", small_bom(), XLSX)}
    peek = client.post(f"/api/quotes/{q['id']}/bom", files=files).json()
    assert peek == {"loaded": False, "sheets": [{"name": "A호기", "rows": 2, "build_quantity": 3, "project_code": "P-1"}]}
    done = client.post(f"/api/quotes/{q['id']}/bom", files=files, data={"sheet_map": json.dumps({"A호기": 2})}).json()
    assert done == {"loaded": True, "counts": {"A호기": 2}, "rows": 2}
    assert client.get(f"/api/quotes/{q['id']}").json()["bom"] == {"rows": 2, "sheets": ["A호기"]}
    assert err(client.post(f"/api/quotes/{q['id']}/bom", files={"file": ("x.xlsx", b"nope", XLSX)})) == (400, "validation")
    assert err(client.post(f"/api/quotes/{q['id']}/bom", files=files, data={"sheet_map": json.dumps({"없음": 1})})) == (400, "validation")


def test_ingest_projects_and_settlement(client):
    tpl = client.get("/api/ingest/template")
    assert tpl.status_code == 200 and tpl.content[:2] == b"PK"
    files = {"file": ("t.xlsx", build_template(), XLSX)}
    dry = client.post("/api/ingest/standard?dry_run=true", files=files).json()
    assert dry == {"loaded": False, "projects": ["EX-0001"], "warnings": []}
    assert client.get("/api/projects").json()["total"] == 0
    assert client.post("/api/ingest/standard", files=files).json()["loaded"] is True
    again = client.post("/api/ingest/standard", files=files)
    assert err(again) == (422, "ingest_failed") and again.json()["error"]["details"][0]["sheet"] == "프로젝트"
    assert client.post("/api/ingest/standard?overwrite=true", files=files).json()["loaded"] is True

    listing = client.get("/api/projects?synthetic=real").json()
    row = listing["items"][0]
    assert listing["total"] == 1 and row["project_code"] == "EX-0001" and row["learnable"] is True and row["main_equipment"] == "Conveyor"
    assert client.get("/api/projects?equipment_type=AGV").json()["total"] == 0
    detail = client.get(f"/api/projects/{row['id']}").json()
    assert detail["settlement"]["actual_cost"] == 47_700_000 and detail["budget"]["direct_cost_total"] == 46_000_000
    assert detail["bom"]["rows"] == 1 and detail["quotes"][0]["status"] == "confirmed"

    q = new_quote(client)
    pid = q["project_id"]
    ds = client.get("/api/models/dataset").json()
    assert (ds["learnable_real"], ds["real_total"], ds["real_excluded"], ds["stage"], ds["next_stage_at"]) == (1, 2, 1, "synthetic", 10)
    assert err(client.put(f"/api/projects/{pid}/settlement", json={"actual_cost": 350_000_000, "delivered_date": "2027-01-20"})) == (400, "validation")  # 수주일 없음
    client.post(f"/api/quotes/{q['id']}/confirm", json={"confirmed_by": "홍길동"})
    done = client.put(f"/api/projects/{pid}/settlement", json={
        "material_cost": 260_000_000, "labor_cost": 40_000_000, "expense_cost": 6_000_000, "design_cost": 38_000_000,
        "delivered_date": "2027-01-20", "order_date": "2026-06-22"}).json()
    assert done["status"] == "done" and done["settlement"]["actual_cost"] == 344_000_000 and done["settlement"]["actual_days"] == 212
    assert done["learnable"] is True and done["dataset"]["learnable_real"] == 2
    assert err(client.put(f"/api/projects/{pid}/settlement", json={"actual_cost": 1, "delivered_date": "2026-01-01"})) == (400, "validation")

    b = client.post(f"/api/projects/{pid}/budget", files={"file": ("b.xlsx", small_budget(), XLSX)}).json()
    assert b["direct_cost_total"] == 680
    assert client.put(f"/api/projects/{pid}", json={"customer_claims": 2}).json()["id"] == pid
    assert err(client.put(f"/api/projects/{pid}", json={"status": "끝"})) == (400, "validation")


def test_models_expert_factors_and_activation(client, db):
    assert client.post("/api/synthetic/generate").json()["created"] == config.SYNTHETIC_COUNT
    assert err(client.post("/api/synthetic/generate")) == (400, "validation")
    assert client.get("/api/models/active").json() is None
    v1 = client.post("/api/models/train", json={}).json()
    v2 = client.post("/api/models/train", json={}).json()
    assert (v1["version"], v2["version"]) == (1, 2) and v2["metrics"]["explain_basis"] == "synthetic_rule"
    assert [m["version"] for m in client.get("/api/models").json()] == [2, 1]
    assert client.get("/api/models/active").json()["version"] == 2
    assert client.post("/api/models/1/activate").json()["is_active"] is True
    assert client.get("/api/models/active").json()["version"] == 1 and err(client.get("/api/models/9")) == (404, "not_found")

    factors = client.get("/api/models/expert-factors").json()
    assert factors["cost"] == [] and {"feature": "equipment_mix", "label": "설비유형 구성"} in factors["choices"]
    top = [i["feature"] for i in client.get("/api/models/1").json()["importance"]["cost"]][:3]
    values = [i["value"] for i in client.get("/api/models/1").json()["importance"]["cost"]]
    assert values == sorted(values, reverse=True) and len(values) == 15  # 중요도는 큰 순서로 나온다
    saved = client.put("/api/models/expert-factors", json={"cost": top, "days": ["md_total"]}).json()
    assert saved["cost"] == top and saved["model"]["metrics"]["explain_basis"] == "expert"
    assert saved["model"]["metrics"]["explain_cost_match"] == 100.0
    assert saved["model"]["judgement"]["explain_cost_match"]["verdict"] == "가상 기준"
    assert err(client.put("/api/models/expert-factors", json={"cost": ["actual_cost"]})) == (400, "validation")


def test_analytics(client, db):
    load_synthetic(db, count=60)
    client.post("/api/models/train", json={})
    q = new_quote(client)
    client.put("/api/settings", json={"baseline_quote_minutes": 240})
    empty = client.get("/api/analytics/profitability").json()
    assert empty["rows"] == [{"group": "사료/물류", "quotes": 1, "amount": 460_000_000, "predicted": 0, "avg_margin": None}]
    assert client.get("/api/analytics/quote-time").json()["avg_minutes"] is None

    low = copy.deepcopy(nonghyup.api_body()) | {"nego_amount": 150_000_000}  # 값을 크게 깎아 저수익으로 만든다
    client.put(f"/api/quotes/{q['id']}", json=low)
    p = client.post(f"/api/quotes/{q['id']}/predict").json()
    assert p["risk"]["profit"] in ("주의", "위험")
    risky = client.get("/api/analytics/risky-quotes").json()
    assert len(risky) == 1 and risky[0]["quote_id"] == q["id"] and risky[0]["reasons"]
    by_type = client.get("/api/analytics/profitability?group=equipment_type").json()
    assert by_type["rows"][0]["group"] == "AGV" and by_type["rows"][0]["avg_margin"] == pytest.approx(p["margin"]["expected"], abs=1e-4)
    assert err(client.get("/api/analytics/profitability?group=x")) == (400, "validation")

    client.post(f"/api/quotes/{q['id']}/confirm", json={"confirmed_by": "홍길동"})
    t = client.get("/api/analytics/quote-time").json()
    assert t["count"] == 1 and t["baseline_minutes"] == 240 and t["reduction"] > 0.9 and t["goal"] == 0.5
    assert client.get("/api/analytics/prediction-vs-actual").json() == []
    client.put(f"/api/projects/{q['project_id']}/settlement", json={"actual_cost": 330_000_000, "delivered_date": "2027-01-20", "order_date": "2026-06-22"})
    pva = client.get("/api/analytics/prediction-vs-actual").json()
    assert len(pva) == 1 and pva[0]["actual_cost"] == 330_000_000 and pva[0]["model_stage"] == "synthetic"
    assert pva[0]["cost_error"] == pytest.approx((p["cost"]["pred"] - 330_000_000) / 330_000_000)


def test_estimate_selection_searches_beyond_first_hundred_and_filters_synthetic(client, db):
    from app.db.models import Project, Quote

    for i in range(102):
        db.add(Project(project_code=f'PAGING-{i:03}', name=f'Pagination {i}', customer='Test', industry='기타',
                       quotes=[Quote(version=1, status='draft')]))
    db.flush()
    quotes = client.get('/api/quotes?page=2&page_size=100').json()
    assert quotes['total'] == 102
    assert [r['project_code'] for r in quotes['items']] == ['PAGING-001', 'PAGING-000']
    match = client.get('/api/quotes?page=1&q=PAGING-000&version=1&status=draft').json()
    assert match['total'] == 1
    assert client.get('/api/quotes?page=1&q=PAGING-000&version=2').json()['total'] == 0
    assert client.get('/api/projects?summary=true&page=2&size=100&q=PAGING').json()['items'][-1]['project_code'] == 'PAGING-000'

    q = new_quote(client)
    load_synthetic(db, count=4)
    real = client.get(f"/api/quotes/{q['id']}/similar?include_synthetic=false")
    assert real.status_code == 200 and real.json() == []
    results = client.get(f"/api/quotes/{q['id']}/similar?include_synthetic=true").json()
    assert results and all(row['is_synthetic'] for row in results)
    assert results[0]['quote_id'] and results[0]['comparison']
    assert 'candidate' in results[0]['comparison'][0] and 'baseline' in results[0]['comparison'][0]

    filtered = client.get(f"/api/analytics/prediction-vs-actual?project_id={q['project_id']}&include_unmatched=true").json()
    assert len(filtered) == 1 and filtered[0]['actual_cost'] is None and filtered[0]['cost_pred'] is None
    assert client.get('/api/analytics/profitability?start=2026-05-01&end=2026-04-01').status_code == 422
    summary = client.get('/api/analytics/profitability?include_synthetic=true').json()['rows']
    assert {row['is_synthetic'] for row in summary} == {False, True}


def test_confirmed_quote_features_use_the_confirmed_revision(client):
    q = new_quote(client)
    quote_id = q['id']
    assert client.post(f'/api/quotes/{quote_id}/confirm', json={'confirmed_by': 'manager'}).status_code == 200
    revised = client.post(f'/api/quotes/{quote_id}/revise').json()
    update = nonghyup.api_body()
    update['items'][0]['quantity'] = 99
    update['project']['requested_days'] = 1
    assert client.put(f"/api/quotes/{revised['id']}", json=update).status_code == 200

    original = client.get(f'/api/quotes/{quote_id}/predictions').json()
    current = client.get(f"/api/quotes/{revised['id']}/predictions").json()
    original_inputs = {row['key']: row['value'] for row in original['saved_inputs']}
    current_inputs = {row['key']: row['value'] for row in current['saved_inputs']}
    assert original_inputs['requested_days'] == 200 and current_inputs['requested_days'] == 1
    assert original_inputs['total_units'] < current_inputs['total_units']


def test_inference_persists_model_used_when_activation_changes(client, db, monkeypatch):
    from types import SimpleNamespace
    from app.db.models import ModelVersion, Prediction
    from app.ml import predict
    from sqlalchemy import select

    q = new_quote(client)
    a = ModelVersion(version=1, is_active=True, data_stage='real', eval_data='real')
    b = ModelVersion(version=2, is_active=False, data_stage='real', eval_data='real')
    db.add_all([a, b])
    db.flush()

    def load_selected(model):
        assert model.id == a.id
        model.is_active = False
        b.is_active = True
        db.flush()
        return SimpleNamespace(
            columns=[], cost=SimpleNamespace(predict=lambda x: [123]),
            days=SimpleNamespace(predict=lambda x: [40]), intervals={'cost': (1, 1), 'days': (0, 0)},
        )

    monkeypatch.setattr(predict, 'get_bundle', load_selected)
    monkeypatch.setattr(predict, '_factors', lambda *args: [])
    response = client.post(f"/api/quotes/{q['id']}/predict")
    assert response.status_code == 200, response.text
    assert response.json()['model']['version'] == 1
    assert response.json()['cost']['pred'] == 123
    assert db.scalar(select(Prediction)).model_version_id == a.id


def _add_test_prediction(db, quote, *, requested_days):
    from app.db.models import ModelVersion, Prediction, Quote
    from sqlalchemy import select

    model = db.scalar(select(ModelVersion))
    if model is None:
        model = ModelVersion(version=1, data_stage='real', eval_data='real')
    row = Prediction(
        quote=db.get(Quote, quote['id']), model_version=model, cost_pred=400_000_000, cost_low=390_000_000,
        cost_high=410_000_000, days_pred=40, days_low=35, days_high=45,
        formula_cost=quote['totals']['formula_cost'], margin_rate=.05,
        risk={'overall': '주의', 'profit': '주의', 'margin': .05, 'quote_amount': quote['totals']['total_amount'],
              'requested_days': requested_days, 'reasons': {'profit': '목표 마진 미달'}},
        features={'requested_days': requested_days},
    )
    db.add(row)
    db.flush()
    return row.id


def test_saved_edit_invalidates_current_analytics_projection(client, db):
    q = new_quote(client)
    qid = q['id']
    run = _add_test_prediction(db, q, requested_days=200)
    assert client.get('/api/analytics/profitability').json()['rows'][0]['predicted'] == 1
    assert len(client.get('/api/analytics/risky-quotes').json()) == 1

    update = nonghyup.api_body()
    update['project']['requested_days'] = 70
    assert client.put(f'/api/quotes/{qid}', json=update).json()['prediction_stale'] is True
    assert client.get('/api/analytics/profitability').json()['rows'][0]['predicted'] == 0
    assert client.get('/api/analytics/risky-quotes').json() == []
    row = client.get('/api/analytics/prediction-vs-actual?include_unmatched=true').json()[0]
    assert row['prediction_state'] == 'stale'
    assert row['cost_pred'] is None and row['expected_margin'] is None and row['days_pred'] is None
    assert row['prediction_id'] == run
    assert client.get(f'/api/quotes/{qid}/predictions').json()['items'][0]['id'] == run


def test_actual_delivery_uses_frozen_revision_and_legacy_date_filter(client, db):
    from datetime import date
    from app.db.models import Quote

    q = new_quote(client)
    db.get(Quote, q['id']).quote_date = date(2026, 1, 1)
    db.flush()
    original = nonghyup.api_body()
    original['project']['requested_days'] = 40
    q = client.put(f"/api/quotes/{q['id']}", json=original).json()
    original_run = _add_test_prediction(db, q, requested_days=40)
    assert client.post(f"/api/quotes/{q['id']}/confirm", json={'confirmed_by': 'tester'}).status_code == 200

    revised = client.post(f"/api/quotes/{q['id']}/revise").json()
    update = nonghyup.api_body()
    update['project']['requested_days'] = 70
    db.get(Quote, revised['id']).quote_date = date(2026, 2, 2)
    db.flush()
    revised = client.put(f"/api/quotes/{revised['id']}", json=update).json()
    _add_test_prediction(db, revised, requested_days=70)
    response = client.put(f"/api/projects/{q['project_id']}/settlement", json={
        'actual_cost': 300_000_000, 'order_date': '2026-02-01', 'delivered_date': '2026-03-23',
    })
    assert response.status_code == 200, response.text

    for flag in ('', '&include_unmatched=true'):
        rows = client.get('/api/analytics/prediction-vs-actual?start=2026-01-01&end=2026-01-31' + flag).json()
        assert len(rows) == 1
        assert rows[0]['quote_id'] == q['id'] and rows[0]['prediction_id'] == original_run
        assert rows[0]['requested_days'] == 40 and rows[0]['actual_over_days'] == 10


def test_signed_bom_inputs_and_summary_survive_draft_replacement(client, db):
    from app.db.models import Quote

    q = new_quote(client)
    qid = q['id']
    files = {'file': ('bom.xlsx', small_bom(), XLSX)}
    mapping = {'sheet_map': json.dumps({'A호기': 2})}
    assert client.post(f'/api/quotes/{qid}/bom', files=files, data=mapping).status_code == 200
    assert client.post(f'/api/quotes/{qid}/confirm', json={'confirmed_by': 'tester'}).status_code == 200
    denied = client.post(f'/api/quotes/{qid}/bom', files=files, data={'sheet_map': '{}'})
    assert err(denied) == (409, 'quote_confirmed')
    assert err(client.post(f'/api/quotes/{qid}/bom', files=files)) == (409, 'quote_confirmed')

    revised = client.post(f'/api/quotes/{qid}/revise').json()
    replacement = client.post(f"/api/quotes/{revised['id']}/bom", files=files, data={'sheet_map': '{}'})
    assert replacement.status_code == 200, replacement.text
    sealed = client.get(f'/api/quotes/{qid}').json()
    saved = client.get(f'/api/quotes/{qid}/predictions').json()
    inputs = {f['key']: f['value'] for f in saved['saved_inputs']}
    assert inputs['bom_rows'] == 2 and inputs['has_bom'] == 1
    assert sealed['bom']['rows'] == 2 and sealed['totals'] == q['totals']
    assert client.get(f"/api/quotes/{revised['id']}").json()['bom']['rows'] == 0

    # Older signed snapshots cannot assert evidence from the currently linked project BOM.
    model = db.get(Quote, qid)
    model.snapshot = {key: value for key, value in model.snapshot.items() if key != 'bom_evidence'}
    db.flush()
    assert client.post(f"/api/quotes/{revised['id']}/bom", files=files, data=mapping).status_code == 200
    old = client.get(f'/api/quotes/{qid}').json()
    assert old['bom']['state'] == 'unavailable' and old['bom']['rows'] is None
    saved = client.get(f'/api/quotes/{qid}/predictions').json()
    assert saved['saved_bom_state'] == 'unavailable'
    assert {f['key']: f['value'] for f in saved['saved_inputs']}['has_bom'] is None
    assert old['totals'] == q['totals'] and client.get(f'/api/quotes/{qid}/export').status_code == 200


@pytest.mark.parametrize('future_revision', [False, True])
def test_actual_margin_uses_revenue_effective_at_report_end(client, db, future_revision):
    from datetime import date, datetime, timezone
    from app.db.models import Budget, Quote

    original = new_quote(client)
    january = db.get(Quote, original['id'])
    january.quote_date = date(2026, 1, 12)
    confirmed = client.post(f"/api/quotes/{january.id}/confirm", json={'confirmed_by': 'tester'}).json()
    january.confirmed_at = datetime(2026, 1, 16, tzinfo=timezone.utc)
    db.flush()

    draft = client.post(f"/api/quotes/{january.id}/revise").json()
    february = db.get(Quote, draft['id'])
    february.quote_date = date(2026, 2, 10)
    db.flush()
    changed = client.put(f"/api/quotes/{february.id}", json=nonghyup.api_body() | {'nego_amount': 200_000_000}).json()
    assert changed['totals']['total_amount'] != confirmed['totals']['total_amount']
    if future_revision:
        # The February quote became effective at midnight on March 1 in Seoul.
        second = client.post(f"/api/quotes/{february.id}/confirm", json={'confirmed_by': 'tester'})
        assert second.status_code == 200, second.text
        february.confirmed_at = datetime(2026, 2, 28, 15, tzinfo=timezone.utc)
        db.flush()

    actual_cost = 276_000_000
    settlement = client.put(f"/api/projects/{original['project_id']}/settlement", json={
        'actual_cost': actual_cost, 'order_date': '2026-01-16', 'delivered_date': '2026-02-26',
    })
    assert settlement.status_code == 200, settlement.text
    base = '/api/analytics/prediction-vs-actual?include_unmatched=true'
    feb_rows = client.get(base + '&start=2026-02-01&end=2026-02-28').json()
    assert len(feb_rows) == 1 and feb_rows[0]['quote_id'] == february.id
    assert feb_rows[0]['revenue'] == 460_000_000
    assert feb_rows[0]['actual_margin'] == pytest.approx(.4)
    if future_revision:
        march_rows = client.get(base + '&start=2026-02-01&end=2026-03-01').json()
        assert march_rows[0]['revenue'] == changed['totals']['total_amount']
    else:
        assert client.get(base).json()[0]['actual_margin'] == pytest.approx(.4)
        january.project.budget = Budget(contract_amount=0)
        db.flush()
        zero = client.get(base + '&start=2026-02-01&end=2026-02-28').json()[0]
        assert zero['revenue'] == 0 and zero['actual_margin'] is None
        assert zero['revenue_basis'] == '계약금액'


def test_current_settlement_uses_undated_standard_import_when_contract_amount_is_blank(client):
    from app.ingest.standard import EXAMPLE, write_book

    book = copy.deepcopy(EXAMPLE)
    book["실행예산"][0]["contract_amount"] = None
    files = {"file": ("standard.xlsx", write_book(book), XLSX)}
    inserted = client.post("/api/ingest/standard", files=files)
    assert inserted.status_code == 200, inserted.text

    base = "/api/analytics/prediction-vs-actual?include_unmatched=true"
    current = client.get(base).json()[0]
    assert current["actual_cost"] == 47_700_000
    assert current["revenue"] == 65_520_000
    assert current["actual_margin"] == pytest.approx((65_520_000 - 47_700_000) / 65_520_000)
    assert current["revenue_basis"] == "일괄 적재 확정 견적금액 (확정일 미확인)"
    assert client.get(f"/api/quotes/{current['quote_id']}").json()["confirmed_at"] is None

    historical = client.get(base + "&end=2025-12-31").json()[0]
    assert historical["actual_cost"] == 47_700_000
    assert historical["revenue"] is None and historical["actual_margin"] is None and historical["revenue_basis"] is None

    revision = client.post(f"/api/quotes/{current['quote_id']}/revise").json()
    changed = client.put(f"/api/quotes/{revision['id']}", json=revision | {"nego_amount": 1_000_000})
    assert changed.status_code == 200, changed.text
    signed = client.post(f"/api/quotes/{revision['id']}/confirm", json={"confirmed_by": "manager"}).json()
    assert signed["confirmed_at"] is not None
    assert signed["totals"]["total_amount"] != current["revenue"]
    replacement = client.get(base).json()[0]
    assert replacement["revenue"] == signed["totals"]["total_amount"]
    assert replacement["revenue_basis"] == "확정 견적금액"
