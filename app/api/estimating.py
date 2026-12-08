"""견적 수익성·정산 비교. 레거시 통계 URL과 기존 기본 응답을 유지한다."""

from datetime import date, datetime, timezone
from typing import Annotated
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.api.access import DB
from app.db.models import Project, Quote
from app.ingest.standard import IMPORTED_CONFIRMED_BY
from app.ml import features as F
from app.services import auth
from app.services.quotes import QuoteError, prediction_is_stale
from app.services.settings_store import get_settings

router = APIRouter(prefix="/api/analytics")
SEOUL = ZoneInfo("Asia/Seoul")


class QuoteFilters(BaseModel):
    project_id: int | None = Field(None, ge=1)
    industry: str | None = None
    start: date | None = None
    end: date | None = None
    include_synthetic: bool = False


Filters = Annotated[QuoteFilters, Query()]


def _latest_quotes(db: Session, filters: QuoteFilters) -> list[Quote]:
    if filters.start and filters.end and filters.start > filters.end:
        raise QuoteError("date_range", "시작일은 종료일보다 앞서야 합니다.", 422)
    query = select(Quote).join(Quote.project)
    if not filters.include_synthetic:
        query = query.where(~Quote.is_synthetic, ~Project.is_synthetic)
    if filters.project_id is not None:
        auth.require_project(db, filters.project_id)
        query = query.where(Quote.project_id == filters.project_id)
    if filters.industry:
        query = query.where(Project.industry == filters.industry)
    query = query.options(selectinload(Quote.predictions), selectinload(Quote.project)).order_by(Quote.version, Quote.id)
    if filters.start:
        query = query.where(Quote.quote_date >= filters.start)
    if filters.end:
        query = query.where(Quote.quote_date <= filters.end)
    return list({quote.project_id: quote for quote in db.scalars(query)}.values())


def _eligible_revision(quote: Quote, filters: QuoteFilters) -> bool:
    if not filters.include_synthetic and quote.is_synthetic:
        return False
    if filters.start and (quote.quote_date is None or quote.quote_date < filters.start):
        return False
    return not (filters.end and (quote.quote_date is None or quote.quote_date > filters.end))


def _confirmed_revenue(project: Project, filters: QuoteFilters, as_of: datetime) -> tuple[int | None, str | None]:
    # A signed price can predate the quote-selection window. Authorization
    # already scopes this project's revisions.
    confirmed = [
        quote for quote in project.quotes
        if quote.status == "confirmed" and (filters.include_synthetic or not quote.is_synthetic)
    ]
    effective = (
        quote for quote in confirmed
        if quote.confirmed_at is not None and quote.confirmed_at <= as_of
        and (filters.end is None or quote.confirmed_at.astimezone(SEOUL).date() <= filters.end)
    )
    latest = max(effective, key=lambda quote: (quote.confirmed_at, quote.version, quote.id), default=None)
    if latest is not None:
        return latest.total_amount, "확정 견적금액"
    if filters.end is None:
        # The standard import attests current confirmed status without an effective date.
        imported = (quote for quote in confirmed if quote.confirmed_at is None and quote.confirmed_by == IMPORTED_CONFIRMED_BY)
        latest = max(imported, key=lambda quote: (quote.version, quote.id), default=None)
        if latest is not None:
            return latest.total_amount, "일괄 적재 확정 견적금액 (확정일 미확인)"
    return None, None


def _margin(revenue, cost):
    return (revenue - cost) / revenue if revenue and cost is not None else None


@router.get("/profitability")
def profitability(filters: Filters, group: str = "industry", db: Session = DB):
    if group not in ("industry", "equipment_type"):
        raise ValueError("group은 industry 또는 equipment_type이어야 합니다")
    buckets: dict[tuple[str, bool], dict] = {}
    for quote in _latest_quotes(db, filters):
        p = quote.project
        key = p.industry if group == "industry" else (F.base_features(p, quote).get("main_equipment") or "기타")
        synthetic = quote.is_synthetic or p.is_synthetic
        b = buckets.setdefault((key, synthetic), {"group": key, "quotes": 0, "amount": 0, "margins": []})
        if filters.include_synthetic:
            b["is_synthetic"] = synthetic
        b["quotes"] += 1
        b["amount"] += quote.total_amount or 0
        latest = quote.predictions[-1] if quote.predictions else None
        if latest and latest.margin_rate is not None and not prediction_is_stale(quote, latest):
            b["margins"].append(float(latest.margin_rate))
    rows = []
    for bucket in buckets.values():
        margins = bucket.pop("margins")
        rows.append(bucket | {"predicted": len(margins), "avg_margin": sum(margins) / len(margins) if margins else None})
    return {"target_margin": get_settings(db).target_margin, "rows": sorted(rows, key=lambda r: -r["amount"])}


@router.get("/risky-quotes")
def risky_quotes(filters: Filters, db: Session = DB):
    rows = []
    for quote in _latest_quotes(db, filters):
        latest = quote.predictions[-1] if quote.predictions else None
        risk = (latest.risk or {}) if latest else {}
        if risk.get("overall") in ("주의", "위험") and not prediction_is_stale(quote, latest):
            reasons = [v for k, v in (risk.get("reasons") or {}).items() if risk.get(k) in ("주의", "위험")]
            rows.append({"quote_id": quote.id, "project_id": quote.project_id, "project_code": quote.project.project_code,
                         "name": quote.project.name, "status": quote.status, "total_amount": quote.total_amount,
                         "margin": risk.get("margin"), "delivery_over_days": risk.get("delivery_over_days"),
                         "risk": risk["overall"], "reasons": reasons, "is_synthetic": quote.is_synthetic or quote.project.is_synthetic,
                         "model_stage": latest.model_version.data_stage, "model_version": latest.model_version.version})
    return rows


@router.get("/prediction-vs-actual")
def prediction_vs_actual(filters: Filters, include_unmatched: bool = False, db: Session = DB):
    rows = []
    target_margin = get_settings(db).target_margin
    as_of = datetime.now(timezone.utc)
    for quote in _latest_quotes(db, filters):
        p = quote.project
        settlement = p.settlement
        prediction = quote.predictions[-1] if quote.predictions else None
        eligible = [revision for revision in p.quotes if _eligible_revision(revision, filters)]
        if not include_unmatched:
            if not (filters.start or filters.end):
                history = [item for revision in eligible for item in revision.predictions]
                prediction = max(history, key=lambda item: item.id, default=None)
            if settlement is None or prediction is None:
                continue
        state = "missing"
        if prediction:
            if prediction.quote_id != quote.id:
                state = "historical"
            else:
                state = "stale" if prediction_is_stale(quote, prediction) else "current"
        current = prediction if state == "current" else None
        cost = current.cost_pred if current else None
        days = current.days_pred if current else None
        requested_days = F.quoted_request(quote)
        actual_cost = settlement.actual_cost if settlement else None
        actual_days = settlement.actual_days if settlement else None
        contract = p.budget.contract_amount if p.budget else None
        revenue, revenue_basis = (contract, "계약금액") if contract is not None else _confirmed_revenue(p, filters, as_of)
        rows.append({
            "project_code": p.project_code, "name": p.name, "project_id": p.id,
            "quote_id": prediction.quote_id if prediction else quote.id, "is_synthetic": p.is_synthetic or quote.is_synthetic,
            "prediction_id": prediction.id if prediction else None,
            "prediction_state": state,
            "model_version": prediction.model_version.version if prediction else None,
            "model_stage": prediction.model_version.data_stage if prediction else None,
            "cost_pred": cost, "actual_cost": actual_cost,
            "cost_error": (cost - actual_cost) / actual_cost if cost is not None and actual_cost else None,
            "days_pred": days, "actual_days": actual_days,
            "days_diff": days - actual_days if days is not None and actual_days is not None else None,
            "requested_days": requested_days,
            "actual_over_days": actual_days - requested_days
            if actual_days is not None and requested_days is not None else None,
            "actual_margin": _margin(revenue, actual_cost),
            "expected_margin": current.margin_rate if current else None,
            "target_margin": target_margin,
            "revenue": revenue,
            "revenue_basis": revenue_basis,
        })
    return rows
