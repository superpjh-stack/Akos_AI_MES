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
    assert done["status"] == "confirmed" and done["confirmed_by"] == "홍길동" and done["minutes"] is not None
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
