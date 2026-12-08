"""견적 작성·저장·예측·확정. API(app/api/main.py)가 부르는 업무 로직이다.

규칙: 확정된 견적은 고칠 수 없고, 확정해야 출력할 수 있다. AI 숫자는 담당자가 확정해야 견적서가 된다.
"""

from dataclasses import asdict
from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import config
from app.core.quote_calc import Item, Line, QuoteParams, calc_quote
from app.core.risk import assess
from app.db.models import Prediction, Project, ProjectItem, Quote, QuoteLine
from app.ml import features as F
from app.ml import predict as P
from app.ml import similar as S
from app.services.settings_store import get_settings

PROJECT_FIELDS = [
    "name", "customer", "industry", "install_country", "install_overseas", "install_distance_km", "install_included",
    "electrical_included", "free_issue", "requested_days", "customer_claims",
]
QUOTE_FIELDS = ["quote_no", "quote_date", "profit_rate", "overhead_rate", "safety_applied", "nego_amount",
                "delivery_days", "validity_days", "remarks", "cover_title"]


class QuoteError(Exception):
    def __init__(self, code: str, message: str, status: int = 409):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


def not_found(what: str) -> QuoteError:
    return QuoteError("not_found", f"{what}을(를) 찾을 수 없습니다.", 404)


def get_quote(session: Session, quote_id: int, *, lock: bool = False) -> Quote:
    quote = session.get(Quote, quote_id, with_for_update=True if lock else None, populate_existing=lock)
    if quote is None:
        raise not_found("견적")
    return quote


# ── 계산 ─────────────────────────────────────────────────────────────
def _params(data: dict, settings) -> QuoteParams:
    def pick(key, default):
        return default if data.get(key) is None else data[key]

    return QuoteParams(
        profit_rate=pick("profit_rate", settings.profit_rate), overhead_rate=pick("overhead_rate", settings.overhead_rate),
        safety_rate=settings.safety_rate, safety_applied=pick("safety_applied", settings.safety_applied),
        nego_amount=pick("nego_amount", 0),
    )


def _calc_items(items: list[dict]) -> list[Item]:
    return [
        Item(it.get("name") or "", it.get("quantity") or 0, [
            Line(l["category"], l.get("name") or "", l.get("quantity") or 0, l.get("unit_price") or 0,
                 excluded=bool(l.get("excluded")))
            for l in it.get("lines", [])
        ])
        for it in items
    ]


def calculate(session: Session, data: dict) -> dict:
    """저장하지 않고 금액만 계산한다."""
    try:
        result = calc_quote(_calc_items(data.get("items", [])), _params(data, get_settings(session)))
    except ValueError as e:
        raise QuoteError("validation", str(e), 400) from None
    return asdict(result)


# ── 저장 ─────────────────────────────────────────────────────────────
def _new_project_code(session: Session) -> str:
    prefix = f"Q-{datetime.now(ZoneInfo('Asia/Seoul')):%y%m%d}-"
    n = session.scalar(select(func.count()).select_from(Project).where(Project.project_code.like(prefix + "%"))) or 0
    while True:
        n += 1
        code = f"{prefix}{n:03d}"
        if session.scalar(select(Project.id).where(Project.project_code == code)) is None:
            return code


def _apply(session: Session, quote: Quote, data: dict) -> None:
    """초안에 입력 전체를 반영한다. 품목은 순서(seq)로 맞춰 고치고, 빠진 품목은 지운다."""
    project = quote.project
    for key in PROJECT_FIELDS:
        if key in data.get("project", {}):
            setattr(project, key, data["project"][key])
    settings = get_settings(session)
    params = _params(data, settings)
    for key in QUOTE_FIELDS:
        if key in data:
            setattr(quote, key, data[key])
    quote.profit_rate, quote.overhead_rate = params.profit_rate, params.overhead_rate
    quote.safety_rate, quote.safety_applied, quote.nego_amount = params.safety_rate, params.safety_applied, params.nego_amount
    quote.validity_days = quote.validity_days or settings.validity_days
    quote.quote_date = quote.quote_date or datetime.now(ZoneInfo("Asia/Seoul")).date()

    quote.lines.clear()
    session.flush()
    existing = {i.seq: i for i in project.items}
    kept = []
    for seq, it in enumerate(data.get("items", []), start=1):
        item = existing.get(seq) or ProjectItem(seq=seq, is_synthetic=project.is_synthetic)
        item.name, item.equipment_type = it.get("name") or f"품목 {seq}", it.get("equipment_type") or "기타"
        item.width_mm, item.length_mm, item.payload_ton = it.get("width_mm"), it.get("length_mm"), it.get("payload_ton")
        item.quantity = it.get("quantity") or 0
        if item not in project.items:
            project.items.append(item)
        kept.append(item)
        for n, l in enumerate(it.get("lines", []), start=1):
            line = Line(l["category"], l.get("name") or "", l.get("quantity") or 0, l.get("unit_price") or 0,
                        excluded=bool(l.get("excluded")))
            quote.lines.append(QuoteLine(
                item=item, category=l["category"], seq=n, name=line.name, spec=l.get("spec"), unit=l.get("unit"),
                quantity=line.quantity, unit_price=line.unit_price, amount=line.amount, excluded=line.excluded,
                labor_kind=l.get("labor_kind"), is_synthetic=project.is_synthetic,
            ))
    for item in list(project.items):
        if item not in kept:
            project.items.remove(item)
    try:
        quote.total_amount = calc_quote(_calc_items(data.get("items", [])), params).total_amount
    except ValueError as e:
        raise QuoteError("validation", str(e), 400) from None
    session.flush()


def require_draft(quote: Quote) -> None:
    if quote.status == "confirmed":
        raise QuoteError("quote_confirmed", "확정된 견적은 고칠 수 없습니다. 새 버전을 만들어 고치세요.")


def create_quote(session: Session, data: dict) -> Quote:
    """새 견적을 시작한다. project_id를 주면 그 프로젝트의 다음 버전을 만든다."""
    project_id = data.get("project_id")
    if project_id:
        project = session.get(Project, project_id)
        if project is None:
            raise not_found("프로젝트")
        version = max((q.version for q in project.quotes), default=0) + 1
    else:
        info = data.get("project", {})
        missing = [k for k in ("name", "customer", "industry") if not info.get(k)]
        if missing:
            raise QuoteError("validation", f"프로젝트 정보가 빠졌습니다: {', '.join(missing)}", 400)
        project = Project(project_code=info.get("project_code") or _new_project_code(session), name=info["name"],
                          customer=info["customer"], industry=info["industry"], status="quote")
        session.add(project)
        version = 1
    quote = Quote(version=version, status="draft", started_at=datetime.now(timezone.utc), is_synthetic=project.is_synthetic)
    project.quotes.append(quote)
    session.flush()
    _apply(session, quote, data)
    return quote


def save_quote(session: Session, quote_id: int, data: dict) -> Quote:
    quote = get_quote(session, quote_id)
    require_draft(quote)
    _apply(session, quote, data)
    return quote


def delete_quote(session: Session, quote_id: int) -> None:
    quote = get_quote(session, quote_id)
    require_draft(quote)
    project = quote.project
    if len(project.quotes) == 1 and project.status == "quote":
        from app.services.operations import require_no_operations
        require_no_operations(session, project.id)
    project.quotes.remove(quote)
    session.flush()
    if not project.quotes and project.status == "quote":
        session.delete(project)
        session.flush()


# ── 조회 ─────────────────────────────────────────────────────────────
def _live_payload(quote: Quote) -> dict:
    project = quote.project
    items = []
    for item in project.items:
        lines = [
            {"category": l.category, "name": l.name, "spec": l.spec, "unit": l.unit, "quantity": float(l.quantity or 0),
             "unit_price": l.unit_price, "amount": l.amount, "excluded": l.excluded, "labor_kind": l.labor_kind}
            for l in quote.lines if l.item_id == item.id
        ]
        items.append({"seq": item.seq, "name": item.name, "equipment_type": item.equipment_type, "width_mm": item.width_mm,
                      "length_mm": item.length_mm, "payload_ton": None if item.payload_ton is None else float(item.payload_ton),
                      "quantity": item.quantity, "lines": lines})
    params = QuoteParams(quote.profit_rate, quote.overhead_rate, quote.safety_rate, quote.safety_applied, quote.nego_amount)
    result = calc_quote(_calc_items(items), params)
    for it, calc in zip(items, result.items):
        it["calc"] = {k: v for k, v in asdict(calc).items() if k not in ("name", "quantity")}
    return {
        "project": {k: getattr(project, k) for k in PROJECT_FIELDS} | {"project_code": project.project_code},
        "items": items, "quote_no": quote.quote_no, "quote_date": quote.quote_date, "profit_rate": quote.profit_rate,
        "overhead_rate": quote.overhead_rate, "safety_rate": quote.safety_rate, "safety_applied": quote.safety_applied,
        "nego_amount": quote.nego_amount, "delivery_days": quote.delivery_days, "validity_days": quote.validity_days,
        "remarks": quote.remarks, "cover_title": quote.cover_title,
        "totals": {"items_total": result.items_total, "nego_amount": result.nego_amount,
                   "total_amount": quote.total_amount if quote.status == "confirmed" else result.total_amount,
                   "formula_cost": result.formula_cost},
    }


def _quote_body(quote: Quote) -> dict:
    return quote.snapshot if quote.status == "confirmed" and quote.snapshot else _jsonable(_live_payload(quote))


def quote_payload(session: Session, quote: Quote) -> dict:
    """견적 전체. 확정 견적은 확정 시점에 얼려 둔 내용을 돌려준다."""
    body = _quote_body(quote)
    project = quote.project
    latest = quote.predictions[-1] if quote.predictions else None
    stale = bool(latest and prediction_is_stale(quote, latest, body))
    minutes = None
    if quote.started_at and quote.confirmed_at:
        minutes = round((quote.confirmed_at - quote.started_at).total_seconds() / 60, 1)
    bom, _ = F.bom_evidence(quote)
    return {key: value for key, value in body.items() if key != "bom_evidence"} | {
        "id": quote.id, "project_id": project.id, "version": quote.version, "status": quote.status,
        "is_synthetic": quote.is_synthetic or project.is_synthetic, "started_at": _iso(quote.started_at), "confirmed_at": _iso(quote.confirmed_at),
        "confirmed_by": quote.confirmed_by, "minutes": minutes,
        "bom": bom,
        "prediction": prediction_payload(latest, session) if latest else None, "prediction_stale": stale,
        "revisions": [{"id": revision.id, "version": revision.version, "status": revision.status,
                       "confirmed_at": _iso(revision.confirmed_at), "confirmed_by": revision.confirmed_by}
                      for revision in project.quotes],
    }


def _iso(value):
    return value.isoformat() if value else None


def _jsonable(value):
    if isinstance(value, dict):
        return {k: _jsonable(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_jsonable(v) for v in value]
    return value.isoformat() if isinstance(value, (date, datetime)) else value


# ── 예측 ─────────────────────────────────────────────────────────────
def prediction_payload(row: Prediction, session: Session) -> dict:
    risk = row.risk or {}
    allowed = session.info.get("allowed_projects")
    similar = row.similar or []
    if allowed is not None:
        similar = [candidate for candidate in similar if candidate.get("project_id") in allowed]
    return {
        "id": row.id, "created_at": _iso(row.created_at), "model": P.model_info(row.model_version),
        "bom_used": row.bom_used, "formula": {"cost": row.formula_cost, "quote_amount": risk.get("quote_amount")},
        "cost": {"pred": row.cost_pred, "low": row.cost_low, "high": row.cost_high},
        "days": {"pred": row.days_pred, "low": row.days_low, "high": row.days_high, "requested": risk.get("requested_days")},
        "margin": {"expected": risk.get("margin"), "conservative": risk.get("margin_conservative"), "target": risk.get("target_margin")},
        "risk": {k: risk.get(k) for k in ("overall", "profit", "delivery", "gap", "delivery_over_days", "gap_rate", "reasons")},
        "factors": {"cost": row.shap_cost, "days": row.shap_days}, "similar": similar,
        "inputs": feature_rows(row.features or {}),
    }


def prediction_is_stale(quote: Quote, row: Prediction, body: dict | None = None) -> bool:
    body = body if body is not None else _quote_body(quote)
    risk = row.risk or {}
    if row.formula_cost != body["totals"]["formula_cost"]:
        return True
    if "quote_amount" in risk and risk["quote_amount"] != body["totals"]["total_amount"]:
        return True
    if "requested_days" in risk and risk["requested_days"] != F.quoted_request(quote):
        return True
    if quote.status == "confirmed" and quote.snapshot and "bom_evidence" not in quote.snapshot:
        # An older run that had a known BOM state used live data of uncertain vintage.
        if "has_bom" not in (row.features or {}) or row.features["has_bom"] is not None:
            return True
    if not row.features:
        return False
    current = F.base_features(quote.project, quote)
    return any(F.display_value(key, current) != row.features[key] for key in current.keys() & row.features.keys())


def feature_rows(features: dict) -> list[dict]:
    return [{"key": key, "label": F.label(key), "value": F.display_value(key, features)}
            for key in F.FEATURES if key in features]


def prediction_history(session: Session, quote_id: int) -> dict:
    quote = get_quote(session, quote_id)
    return {"items": [prediction_payload(row, session) for row in reversed(quote.predictions)],
            "saved_bom_state": F.bom_evidence_state(quote),
            "saved_inputs": feature_rows(F.project_features(session, quote.project, quote))}


def run_prediction(session: Session, quote_id: int) -> dict:
    """저장된 견적으로 예측·유사 검색·리스크 판단을 하고 이력에 남긴다."""
    quote = get_quote(session, quote_id)
    if not F.has_quote_lines(quote):
        raise QuoteError("validation", "견적 내역이 없습니다. 품목과 내역을 먼저 저장하세요.", 400)
    try:
        result = P.predict(session, quote.project, quote)
    except P.NoActiveModel as e:
        raise QuoteError("no_active_model", str(e)) from None
    settings = get_settings(session)
    risk = assess(quote.total_amount, result.cost["pred"], result.cost["high"], result.formula_cost, result.days["pred"],
                  result.days["low"], result.days["requested"], settings.target_margin, settings.gap_threshold)
    risk |= {"quote_amount": quote.total_amount, "requested_days": result.days["requested"]}
    similar = S.find_similar(session, quote.project, quote)
    row = P.save_prediction(session, quote, result, margin_rate=risk["margin"], risk=risk, similar=similar)
    session.refresh(row)
    quote.predictions.append(row) if row not in quote.predictions else None
    return prediction_payload(row, session)


# ── 확정 ─────────────────────────────────────────────────────────────
def confirm(session: Session, quote_id: int, confirmed_by: str) -> Quote:
    quote = get_quote(session, quote_id, lock=True)
    require_draft(quote)
    if not (confirmed_by or "").strip():
        raise QuoteError("validation", "확정 담당자 이름을 적어야 합니다.", 400)
    if not quote.lines:
        raise QuoteError("validation", "견적 내역이 없는 견적은 확정할 수 없습니다.", 400)
    quote.snapshot = _jsonable(_live_payload(quote)) | {"bom_evidence": F.capture_bom(quote.project)}
    quote.status, quote.confirmed_by, quote.confirmed_at = "confirmed", confirmed_by.strip(), datetime.now(timezone.utc)
    session.flush()
    return quote


def revise(session: Session, quote_id: int) -> Quote:
    """확정 견적을 복사해 다음 버전 초안을 만든다."""
    source = get_quote(session, quote_id)
    if source.status != "confirmed":
        raise QuoteError("quote_not_confirmed", "확정된 견적만 새 버전으로 만들 수 있습니다. 초안은 그대로 고치세요.")
    body = source.snapshot or _jsonable(_live_payload(source))
    data = {k: body.get(k) for k in QUOTE_FIELDS if k != "quote_date"} | {
        "project_id": source.project_id, "items": body["items"], "project": body["project"],
    }
    return create_quote(session, data)


def require_confirmed(quote: Quote) -> None:
    if quote.status != "confirmed":
        raise QuoteError("quote_not_confirmed", "확정한 견적만 출력할 수 있습니다. 담당자가 검토한 뒤 확정하세요.")


def list_quotes(session: Session, status: str | None = None, q: str | None = None, include_synthetic: bool = False,
                limit: int = 300, *, project_id: int | None = None, version: int | None = None,
                page: int | None = None, overview: bool = False) -> list[dict] | dict:
    stmt = select(Quote).join(Project)
    if project_id is not None:
        stmt = stmt.where(Quote.project_id == project_id)
    if version is not None:
        stmt = stmt.where(Quote.version == version)
    if not include_synthetic:
        stmt = stmt.where(~Quote.is_synthetic, ~Project.is_synthetic)
    if q:
        like = f"%{q}%"
        stmt = stmt.where(Project.name.ilike(like) | Project.customer.ilike(like) | Project.project_code.ilike(like))
    summary = None
    if overview:
        counts = session.execute(stmt.with_only_columns(
            func.count(Quote.id).label('total'),
            func.count(Quote.id).filter(Quote.status == 'draft').label('draft'),
            func.count(Quote.id).filter(Quote.status == 'confirmed').label('confirmed'),
        )).mappings().one()
        summary = dict(counts)
    if status:
        stmt = stmt.where(Quote.status == status)
    total = session.scalar(stmt.with_only_columns(func.count(Quote.id))) if page is not None else None
    stmt = stmt.order_by(Quote.id.desc()).limit(limit).offset(((page or 1) - 1) * limit)
    rows = []
    for quote in session.scalars(stmt):
        p, latest = quote.project, (quote.predictions[-1] if quote.predictions else None)
        minutes = None
        if quote.started_at and quote.confirmed_at:
            minutes = round((quote.confirmed_at - quote.started_at).total_seconds() / 60, 1)
        stale = bool(latest and prediction_is_stale(quote, latest)) if overview else False
        rows.append({
            "id": quote.id, "project_id": p.id, "project_code": p.project_code, "name": p.name, "customer": p.customer,
            "is_synthetic": quote.is_synthetic or p.is_synthetic, "version": quote.version, "status": quote.status,
            "total_amount": quote.total_amount, "quote_date": _iso(quote.quote_date), "delivery_days": quote.delivery_days,
            "cost_pred": latest.cost_pred if latest else None, "days_pred": latest.days_pred if latest else None,
            "formula_cost": latest.formula_cost if latest else None,
            "margin": (latest.risk or {}).get("margin") if latest else None,
            "risk": (latest.risk or {}).get("overall") if latest else None, "minutes": minutes,
            **({"prediction_stale": stale} if overview else {}),
        })
    return rows if page is None else {"items": rows, "total": total, "page": page, "page_size": limit,
                                     **({"summary": summary} if overview else {})}
