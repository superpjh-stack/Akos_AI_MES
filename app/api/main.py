"""API. 주소와 응답 형식은 docs/설계/04-API.md.

실행: .venv/bin/uvicorn app.api.main:app --port 8000
"""

from contextlib import asynccontextmanager
from typing import Any

from fastapi import Body, Depends, FastAPI, File, Form, Query, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import config
from app.db.models import Code, ExpertFactor, ModelVersion, Prediction, Project, Quote, Settlement
from app.db.session import get_engine, init_db
from app.ingest import standard
from app.ingest.acos_bom import load_bom, read_bom
from app.ingest.acos_budget import load_budget
from app.ml import features as F
from app.ml import metrics as M
from app.ml import predict as P
from app.ml import similar as S
from app.ml import train as T
from app.services import quotes as Q
from app.services import settings_store
from app.synth.generate import count_synthetic, load_synthetic

@asynccontextmanager
async def _lifespan(_: FastAPI):
    init_db()  # DB와 표가 없으면 만든다
    yield


app = FastAPI(title="아코스 견적자동화 AI", version="0.1.0", lifespan=_lifespan)


def get_db():
    from sqlalchemy.orm import sessionmaker

    session = sessionmaker(get_engine(), expire_on_commit=False)()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


DB = Depends(get_db)


# ── 오류 ─────────────────────────────────────────────────────────────
def _error(status: int, code: str, message: str, details: list | None = None) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message, "details": details or []}})


@app.exception_handler(Q.QuoteError)
async def _quote_error(_: Request, e: Q.QuoteError):
    return _error(e.status, e.code, e.message)


@app.exception_handler(standard.IngestError)
async def _ingest_error(_: Request, e: standard.IngestError):
    return _error(422, "ingest_failed", str(e), [i.as_dict() for i in e.result.errors])


@app.exception_handler(T.NotEnoughData)
async def _not_enough(_: Request, e: T.NotEnoughData):
    return _error(409, "not_enough_data", str(e))


@app.exception_handler(ValueError)
async def _value_error(_: Request, e: ValueError):
    return _error(400, "validation", str(e))


# ── 입력 형식 ────────────────────────────────────────────────────────
class LineIn(BaseModel):
    category: str
    name: str = ""
    spec: str | None = None
    unit: str | None = None
    quantity: float | None = 0
    unit_price: int | None = 0
    excluded: bool = False
    labor_kind: str | None = None


class ItemIn(BaseModel):
    name: str = ""
    equipment_type: str = "기타"
    width_mm: int | None = None
    length_mm: int | None = None
    payload_ton: float | None = None
    quantity: int | None = 0
    lines: list[LineIn] = Field(default_factory=list)


class QuoteIn(BaseModel):
    project_id: int | None = None
    project: dict[str, Any] = Field(default_factory=dict)
    items: list[ItemIn] = Field(default_factory=list)
    quote_no: str | None = None
    profit_rate: float | None = None
    overhead_rate: float | None = None
    safety_applied: bool | None = None
    nego_amount: int | None = None
    delivery_days: int | None = None
    validity_days: int | None = None
    remarks: str | None = None
    cover_title: str | None = None


class SuggestIn(BaseModel):
    equipment_type: str
    width_mm: int | None = None
    length_mm: int | None = None
    payload_ton: float | None = None
    quantity: int | None = None


def _body(data: QuoteIn) -> dict:
    return data.model_dump(exclude_unset=True) | {"items": [i.model_dump() for i in data.items]}


# ── 견적 ─────────────────────────────────────────────────────────────
@app.post("/api/quotes")
def create_quote(data: QuoteIn, db: Session = DB):
    return Q.quote_payload(db, Q.create_quote(db, _body(data)))


@app.post("/api/quotes/calculate")
def calculate(data: QuoteIn, db: Session = DB):
    return Q.calculate(db, _body(data))


@app.get("/api/quotes")
def list_quotes(status: str | None = None, q: str | None = None, include_synthetic: bool = False, db: Session = DB):
    return Q.list_quotes(db, status, q, include_synthetic)


@app.get("/api/quotes/{quote_id}")
def get_quote(quote_id: int, db: Session = DB):
    return Q.quote_payload(db, Q.get_quote(db, quote_id))


@app.put("/api/quotes/{quote_id}")
def save_quote(quote_id: int, data: QuoteIn, db: Session = DB):
    return Q.quote_payload(db, Q.save_quote(db, quote_id, _body(data)))


@app.delete("/api/quotes/{quote_id}")
def delete_quote(quote_id: int, db: Session = DB):
    Q.delete_quote(db, quote_id)
    return {"deleted": True}


@app.post("/api/quotes/{quote_id}/suggest-lines")
def suggest_lines(quote_id: int, item: SuggestIn, db: Session = DB):
    quote = Q.get_quote(db, quote_id)
    return S.suggest_lines(db, **item.model_dump(), exclude_project_id=quote.project_id)


@app.post("/api/quotes/{quote_id}/bom")
async def upload_bom(quote_id: int, file: UploadFile = File(...), sheet_map: str | None = Form(None), db: Session = DB):
    """sheet_map 없이 부르면 시트 목록만 돌려준다. sheet_map은 JSON: {"시트 이름": 품목 순번 또는 null}."""
    import json

    quote = Q.get_quote(db, quote_id)
    data = await file.read()
    try:
        sheets = read_bom(data)
    except Exception:
        raise ValueError("구매BOM 엑셀(.xlsx)을 열 수 없습니다") from None
    if not sheets:
        raise ValueError("BOM 열 제목(첫 칸이 NO.)이 있는 시트를 찾지 못했습니다")
    if sheet_map is None:
        return {"loaded": False, "sheets": [{"name": s.name, "rows": len(s.rows), "build_quantity": s.build_quantity,
                                               "project_code": s.project_code} for s in sheets]}
    counts = load_bom(db, quote.project, data, json.loads(sheet_map))
    return {"loaded": True, "counts": counts, "rows": sum(counts.values())}


@app.post("/api/quotes/{quote_id}/predict")
def predict(quote_id: int, db: Session = DB):
    return Q.run_prediction(db, quote_id)


@app.get("/api/quotes/{quote_id}/similar")
def similar(quote_id: int, limit: int = 5, db: Session = DB):
    quote = Q.get_quote(db, quote_id)
    return S.find_similar(db, quote.project, quote, limit)


@app.post("/api/quotes/{quote_id}/confirm")
def confirm(quote_id: int, confirmed_by: str = Body(..., embed=True), db: Session = DB):
    return Q.quote_payload(db, Q.confirm(db, quote_id, confirmed_by))


@app.post("/api/quotes/{quote_id}/revise")
def revise(quote_id: int, db: Session = DB):
    return Q.quote_payload(db, Q.revise(db, quote_id))


@app.get("/api/quotes/{quote_id}/export")
def export(quote_id: int, internal: bool = False, db: Session = DB):
    from urllib.parse import quote as urlquote

    quote = Q.get_quote(db, quote_id)
    Q.require_confirmed(quote)
    from app.export.quote_xlsx import build_quote_xlsx  # 확정 여부를 먼저 본다

    filename, content = build_quote_xlsx(db, quote, internal=internal)
    return Response(content, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f"attachment; filename*=UTF-8''{urlquote(filename)}"})


# ── 프로젝트 ─────────────────────────────────────────────────────────
def _project_row(p: Project) -> dict:
    quote = F.latest_quote(p, confirmed_only=True) or F.latest_quote(p)
    base = F.base_features(p, quote) if quote else {}
    s = p.settlement
    return {
        "id": p.id, "project_code": p.project_code, "name": p.name, "customer": p.customer, "industry": p.industry,
        "is_synthetic": p.is_synthetic, "status": p.status, "main_equipment": base.get("main_equipment"),
        "total_units": base.get("total_units"), "quote_amount": quote.total_amount if quote else None,
        "order_date": Q._iso(p.order_date), "requested_days": p.requested_days,
        "actual_cost": s.actual_cost if s else None, "actual_days": s.actual_days if s else None,
        "learnable": F.is_learnable(p),
    }


@app.get("/api/projects")
def list_projects(status: str | None = None, industry: str | None = None, equipment_type: str | None = None,
                  synthetic: str = "all", q: str | None = None, page: int = 1, size: int = 50, db: Session = DB):
    stmt = select(Project).order_by(Project.is_synthetic, Project.id.desc())
    if status:
        stmt = stmt.where(Project.status == status)
    if industry:
        stmt = stmt.where(Project.industry == industry)
    if synthetic in ("real", "synthetic"):
        stmt = stmt.where(Project.is_synthetic == (synthetic == "synthetic"))
    if q:
        like = f"%{q}%"
        stmt = stmt.where(Project.name.ilike(like) | Project.customer.ilike(like) | Project.project_code.ilike(like))
    rows = [_project_row(p) for p in db.scalars(stmt)]
    if equipment_type:
        rows = [r for r in rows if r["main_equipment"] == equipment_type]
    start = (max(page, 1) - 1) * size
    return {"total": len(rows), "page": page, "items": rows[start:start + size]}


def _get_project(db: Session, project_id: int) -> Project:
    project = db.get(Project, project_id)
    if project is None:
        raise Q.not_found("프로젝트")
    return project


@app.get("/api/projects/{project_id}")
def get_project(project_id: int, db: Session = DB):
    p = _get_project(db, project_id)
    b, s = p.budget, p.settlement
    bom = [x for x in p.bom_lines if x.name]
    return _project_row(p) | {
        "install_overseas": p.install_overseas, "install_included": p.install_included,
        "electrical_included": p.electrical_included, "free_issue": p.free_issue, "install_distance_km": p.install_distance_km,
        "customer_claims": p.customer_claims,
        "items": [{"seq": i.seq, "name": i.name, "equipment_type": i.equipment_type, "width_mm": i.width_mm,
                   "length_mm": i.length_mm, "payload_ton": None if i.payload_ton is None else float(i.payload_ton),
                   "quantity": i.quantity} for i in p.items],
        "quotes": [{"id": q.id, "version": q.version, "status": q.status, "total_amount": q.total_amount,
                    "quote_date": Q._iso(q.quote_date), "confirmed_by": q.confirmed_by} for q in p.quotes],
        "budget": None if b is None else {
            k: getattr(b, k) for k in ("contract_amount", "material_total", "labor_total", "expense_total", "design_cost",
                                       "direct_cost_total", "indirect_cost", "admin_cost", "total_cost", "detail")},
        "bom": {"rows": len(bom), "makers": len({x.maker for x in bom if x.maker}),
                "free_issue_rows": sum(1 for x in bom if x.free_issue), "sheets": sorted({x.sheet for x in bom if x.sheet})},
        "settlement": None if s is None else {
            "material_cost": s.material_cost, "labor_cost": s.labor_cost, "expense_cost": s.expense_cost,
            "design_cost": s.design_cost, "actual_cost": s.actual_cost, "delivered_date": Q._iso(s.delivered_date),
            "actual_days": s.actual_days, "actual_md_design": s.actual_md_design,
            "actual_md_fabrication": s.actual_md_fabrication, "actual_md_assembly": s.actual_md_assembly},
    }


class ProjectIn(BaseModel):
    name: str | None = None
    customer: str | None = None
    industry: str | None = None
    order_date: str | None = None
    requested_days: int | None = None
    status: str | None = None
    customer_claims: int | None = None


@app.put("/api/projects/{project_id}")
def update_project(project_id: int, data: ProjectIn, db: Session = DB):
    from datetime import date

    p = _get_project(db, project_id)
    values = data.model_dump(exclude_unset=True)
    if "status" in values and values["status"] not in ("quote", "active", "done"):
        raise ValueError("상태는 quote, active, done 중 하나여야 합니다")
    if values.get("order_date"):
        values["order_date"] = date.fromisoformat(values["order_date"])
    for k, v in values.items():
        setattr(p, k, v)
    db.flush()
    return _project_row(p)


class SettlementIn(BaseModel):
    actual_cost: int | None = None
    material_cost: int | None = None
    labor_cost: int | None = None
    expense_cost: int | None = None
    design_cost: int | None = None
    delivered_date: str
    order_date: str | None = None
    actual_md_design: float | None = None
    actual_md_fabrication: float | None = None
    actual_md_assembly: float | None = None


@app.put("/api/projects/{project_id}/settlement")
def put_settlement(project_id: int, data: SettlementIn, db: Session = DB):
    """정산 원가와 납품일을 등록한다. 등록하면 프로젝트가 완료 상태가 되어 학습에 쓰인다."""
    from datetime import date

    p = _get_project(db, project_id)
    if p.is_synthetic:
        raise ValueError("가상 프로젝트의 정산은 고칠 수 없습니다")
    parts = [data.material_cost, data.labor_cost, data.expense_cost, data.design_cost]
    actual = data.actual_cost if data.actual_cost else sum(v for v in parts if v)
    if not actual or actual <= 0:
        raise ValueError("정산 원가(합계 또는 구분별 금액)를 넣어야 합니다")
    delivered = date.fromisoformat(data.delivered_date)
    if data.order_date:
        p.order_date = date.fromisoformat(data.order_date)
    if p.order_date is None:
        raise ValueError("수주일이 없습니다. 수주일을 함께 넣어야 실제 소요일수를 계산할 수 있습니다")
    if delivered < p.order_date:
        raise ValueError("납품일이 수주일보다 앞섭니다")
    if p.settlement is not None:
        db.delete(p.settlement)
        db.flush()
    p.settlement = Settlement(
        actual_cost=actual, material_cost=data.material_cost, labor_cost=data.labor_cost, expense_cost=data.expense_cost,
        design_cost=data.design_cost, delivered_date=delivered, actual_days=(delivered - p.order_date).days,
        actual_md_design=data.actual_md_design, actual_md_fabrication=data.actual_md_fabrication,
        actual_md_assembly=data.actual_md_assembly,
    )
    p.status = "done"
    db.flush()
    return get_project(project_id, db) | {"dataset": dataset_summary(db)}


@app.post("/api/projects/{project_id}/budget")
async def upload_budget(project_id: int, file: UploadFile = File(...), db: Session = DB):
    p = _get_project(db, project_id)
    b = load_budget(db, p, await file.read())
    return {"direct_cost_total": b.direct_cost_total, "total_cost": b.total_cost, "detail_rows": len(b.detail or [])}


@app.delete("/api/projects/{project_id}")
def delete_project(project_id: int, db: Session = DB):
    p = _get_project(db, project_id)
    if p.is_synthetic:
        raise ValueError("가상 프로젝트는 모델 관리의 '가상 프로젝트 다시 만들기'로만 바꿀 수 있습니다")
    if any(q.status == "confirmed" for q in p.quotes):
        raise Q.QuoteError("quote_confirmed", "확정 견적이 있는 프로젝트는 지울 수 없습니다.")
    db.delete(p)
    db.flush()
    return {"deleted": True}


# ── 적재 ─────────────────────────────────────────────────────────────
@app.get("/api/ingest/template")
def ingest_template():
    return Response(standard.build_template(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": "attachment; filename*=UTF-8''%ED%91%9C%EC%A4%80%EC%A0%81%EC%9E%AC%EC%96%91%EC%8B%9D.xlsx"})


@app.post("/api/ingest/standard")
async def ingest_standard(file: UploadFile = File(...), dry_run: bool = False, overwrite: bool = False, db: Session = DB):
    result = standard.load(db, await file.read(), overwrite=overwrite, dry_run=dry_run)
    return {"loaded": result.loaded, "projects": result.project_codes, "warnings": [w.as_dict() for w in result.warnings]}


# ── 수익성 현황 ──────────────────────────────────────────────────────
def _latest_real_quotes(db: Session) -> list[Quote]:
    quotes = {}
    for quote in db.scalars(select(Quote).where(~Quote.is_synthetic).order_by(Quote.version)):
        quotes[quote.project_id] = quote
    return list(quotes.values())


@app.get("/api/analytics/profitability")
def profitability(group: str = "industry", db: Session = DB):
    if group not in ("industry", "equipment_type"):
        raise ValueError("group은 industry 또는 equipment_type이어야 합니다")
    buckets: dict[str, dict] = {}
    for quote in _latest_real_quotes(db):
        p = quote.project
        key = p.industry if group == "industry" else (F.base_features(p, quote).get("main_equipment") or "기타")
        b = buckets.setdefault(key, {"group": key, "quotes": 0, "amount": 0, "margins": []})
        b["quotes"] += 1
        b["amount"] += quote.total_amount or 0
        latest = quote.predictions[-1] if quote.predictions else None
        if latest and latest.margin_rate is not None:
            b["margins"].append(float(latest.margin_rate))
    rows = [{"group": b["group"], "quotes": b["quotes"], "amount": b["amount"], "predicted": len(b["margins"]),
             "avg_margin": sum(b["margins"]) / len(b["margins"]) if b["margins"] else None} for b in buckets.values()]
    return {"target_margin": settings_store.get_settings(db).target_margin, "rows": sorted(rows, key=lambda r: -r["amount"])}


@app.get("/api/analytics/risky-quotes")
def risky_quotes(db: Session = DB):
    rows = []
    for quote in _latest_real_quotes(db):
        latest = quote.predictions[-1] if quote.predictions else None
        risk = (latest.risk or {}) if latest else {}
        if risk.get("overall") in ("주의", "위험"):
            reasons = [v for k, v in (risk.get("reasons") or {}).items() if risk.get(k) in ("주의", "위험")]
            rows.append({"quote_id": quote.id, "project_code": quote.project.project_code, "name": quote.project.name,
                         "status": quote.status, "total_amount": quote.total_amount, "margin": risk.get("margin"),
                         "delivery_over_days": risk.get("delivery_over_days"), "risk": risk["overall"], "reasons": reasons})
    return rows


@app.get("/api/analytics/quote-time")
def quote_time(db: Session = DB):
    minutes = [(q.confirmed_at - q.started_at).total_seconds() / 60
               for q in db.scalars(select(Quote).where(~Quote.is_synthetic, Quote.status == "confirmed"))
               if q.started_at and q.confirmed_at]
    baseline = settings_store.get_settings(db).baseline_quote_minutes
    avg = sum(minutes) / len(minutes) if minutes else None
    reduction = (baseline - avg) / baseline if baseline and avg is not None else None
    return {"count": len(minutes), "avg_minutes": avg, "baseline_minutes": baseline, "reduction": reduction, "goal": 0.5}


@app.get("/api/analytics/prediction-vs-actual")
def prediction_vs_actual(db: Session = DB):
    rows = []
    for p in db.scalars(select(Project).where(~Project.is_synthetic)):
        s = p.settlement
        preds = [pr for q in p.quotes for pr in q.predictions]
        if not s or not preds:
            continue
        pr = preds[-1]
        rows.append({"project_code": p.project_code, "name": p.name, "model_version": pr.model_version.version,
                     "model_stage": pr.model_version.data_stage, "cost_pred": pr.cost_pred, "actual_cost": s.actual_cost,
                     "cost_error": (pr.cost_pred - s.actual_cost) / s.actual_cost if s.actual_cost else None,
                     "days_pred": pr.days_pred, "actual_days": s.actual_days,
                     "days_diff": None if s.actual_days is None else pr.days_pred - s.actual_days})
    return rows


# ── 모델 관리 ────────────────────────────────────────────────────────
def dataset_summary(db: Session) -> dict:
    projects = list(db.scalars(select(Project)))
    learn_real = sum(1 for p in projects if not p.is_synthetic and F.is_learnable(p))
    learn_synth = sum(1 for p in projects if p.is_synthetic and F.is_learnable(p))
    real_total = sum(1 for p in projects if not p.is_synthetic)
    stage = T.decide_stage(learn_real)
    nxt = {"synthetic": config.STAGE_MIXED_MIN_REAL, "mixed": config.STAGE_REAL_MIN_REAL}.get(stage)
    return {"learnable_real": learn_real, "learnable_synthetic": learn_synth, "real_total": real_total,
            "real_excluded": real_total - learn_real, "synthetic_total": count_synthetic(db), "stage": stage,
            "next_stage_at": nxt, "min_train_rows": config.MIN_TRAIN_ROWS}


def _model_row(mv: ModelVersion, detail: bool = False) -> dict:
    m = mv.metrics or {}
    row = {"version": mv.version, "trained_at": Q._iso(mv.trained_at), "data_stage": mv.data_stage, "n_real": mv.n_real,
           "n_synthetic": mv.n_synthetic, "eval_data": mv.eval_data, "is_active": mv.is_active,
           "cost_mape": m.get("cost_mape"), "days_hit_rate": m.get("days_hit_rate"), "days_mae": m.get("days_mae"),
           "n_eval": m.get("n_eval")}
    if detail:
        # JSONB는 키 순서를 지키지 않으므로 값이 큰 순으로 다시 늘어놓는다
        importance = {t: [{"feature": k, "label": F.label(k), "value": v}
                          for k, v in sorted((m.get("importance", {}).get(t) or {}).items(), key=lambda kv: -kv[1])]
                      for t in ("cost", "days")}
        row |= {"metrics": m, "judgement": M.judge(m, mv.eval_data), "weights": mv.weights, "importance": importance,
                "notice": None if mv.data_stage == "real" else
                "가상 데이터로 낸 지표는 학습 절차가 동작하는지 확인한 것입니다. 사업계획서 성능 목표의 달성 여부를 뜻하지 않습니다."}
    return row


@app.get("/api/models/dataset")
def models_dataset(db: Session = DB):
    return dataset_summary(db)


@app.post("/api/models/train")
def models_train(include_synthetic: bool = Body(True, embed=True), db: Session = DB):
    return _model_row(T.train(db, include_synthetic=include_synthetic), detail=True)


@app.get("/api/models")
def models_list(db: Session = DB):
    return [_model_row(mv) for mv in db.scalars(select(ModelVersion).order_by(ModelVersion.version.desc()))]


@app.get("/api/models/active")
def models_active(db: Session = DB):
    mv = T.active_model(db)
    return None if mv is None else _model_row(mv, detail=True)


class FactorsIn(BaseModel):
    cost: list[str] = Field(default_factory=list)
    days: list[str] = Field(default_factory=list)


@app.get("/api/models/expert-factors")
def get_expert_factors(db: Session = DB):
    rows = db.scalars(select(ExpertFactor).order_by(ExpertFactor.target, ExpertFactor.rank)).all()
    choices = [{"feature": f, "label": F.label(f)} for f in dict.fromkeys(F.source_feature(c) for c in F.FEATURES)]
    return {"cost": [r.feature for r in rows if r.target == "cost"], "days": [r.feature for r in rows if r.target == "days"],
            "choices": choices}


@app.put("/api/models/expert-factors")
def put_expert_factors(data: FactorsIn, db: Session = DB):
    """전문가가 고른 주요 변수(순위 순). 저장하면 운영 모델의 설명가능성 지표를 다시 계산한다."""
    known = {F.source_feature(c) for c in F.FEATURES}
    unknown = (set(data.cost) | set(data.days)) - known
    if unknown:
        raise ValueError(f"알 수 없는 변수입니다: {', '.join(sorted(unknown))}")
    for row in db.scalars(select(ExpertFactor)):
        db.delete(row)
    db.flush()
    for target, features in (("cost", data.cost), ("days", data.days)):
        db.add_all(ExpertFactor(target=target, feature=f, rank=i) for i, f in enumerate(dict.fromkeys(features), start=1))
    db.flush()
    mv = T.active_model(db)
    if mv is not None:
        mv.metrics = dict(mv.metrics) | T.explain_metrics(db, P.get_bundle(mv).importance, mv.data_stage)
        db.flush()
    return get_expert_factors(db) | {"model": None if mv is None else _model_row(mv, detail=True)}


@app.get("/api/models/{version}")
def models_get(version: int, db: Session = DB):
    mv = db.scalar(select(ModelVersion).where(ModelVersion.version == version))
    if mv is None:
        raise Q.not_found("모델 버전")
    return _model_row(mv, detail=True)


@app.post("/api/models/{version}/activate")
def models_activate(version: int, db: Session = DB):
    mv = db.scalar(select(ModelVersion).where(ModelVersion.version == version))
    if mv is None:
        raise Q.not_found("모델 버전")
    for other in db.scalars(select(ModelVersion)):
        other.is_active = other.id == mv.id
    db.flush()
    return _model_row(mv, detail=True)


@app.post("/api/synthetic/generate")
def synthetic_generate(replace: bool = False, db: Session = DB):
    return {"created": load_synthetic(db, replace=replace), "dataset": dataset_summary(db)}


# ── 기준정보 ─────────────────────────────────────────────────────────
@app.get("/api/settings")
def get_settings(db: Session = DB):
    return settings_store.as_dict(db)


@app.put("/api/settings")
def put_settings(values: dict[str, Any], db: Session = DB):
    company = values.pop("company", None)
    if values:
        settings_store.update_settings(db, values)
    if company:
        settings_store.update_company(db, company)
    return settings_store.as_dict(db)


@app.get("/api/codes")
def codes(db: Session = DB):
    rows = db.scalars(select(Code).order_by(Code.group, Code.sort)).all()
    return {g: [r.code for r in rows if r.group == g] for g in ("industry", "equipment_type")}


@app.get("/api/health")
def health(db: Session = DB):
    mv = T.active_model(db)
    return {"db": db.scalar(select(func.count()).select_from(Project)) is not None,
            "model": None if mv is None else P.model_info(mv), "predictions": db.scalar(select(func.count()).select_from(Prediction))}
