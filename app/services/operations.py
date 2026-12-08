"""프로젝트 운영 규칙. 로그인 계정으로 기록하며 날짜 규칙을 ML 예측으로 표시하지 않는다."""
from datetime import datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, selectinload

from app import config
from app.services.auth import actor, require_project
from app.db.models import Project, PurchaseOrder, GoodsReceipt, FatResult, OperationAudit
from app.services.quotes import QuoteError, not_found


def today():
    return datetime.now(ZoneInfo("Asia/Seoul")).date()


def project(db, project_id, lock=False):
    require_project(db, project_id)
    stmt = select(Project).where(Project.id == project_id)
    if lock:
        stmt = stmt.with_for_update()
    p = db.scalar(stmt)
    if p is None:
        raise not_found("프로젝트")
    return p


def audit(db, project_id, actor, action, entity_id, details):
    db.add(OperationAudit(project_id=project_id, actor=actor, action=action, entity_id=entity_id, details=details))
    db.flush()


def project_row(p):
    return {"id": p.id, "project_code": p.project_code, "name": p.name, "customer": p.customer,
            "industry": p.industry, "status": p.status, "is_synthetic": p.is_synthetic}


def projects(db, include_synthetic=False):
    stmt = select(Project).order_by(Project.id.desc())
    if not include_synthetic:
        stmt = stmt.where(~Project.is_synthetic)
    return [project_row(p) for p in db.scalars(stmt)]


def issue_project_code(db):
    from app.db.models import ProjectCodeCounter, ProjectCodeIssued
    year = today().year
    while True:
        number = db.scalar(insert(ProjectCodeCounter).values(year=year, last_number=1)
            .on_conflict_do_update(index_elements=['year'], set_={'last_number': ProjectCodeCounter.last_number + 1})
            .returning(ProjectCodeCounter.last_number))
        code = f'ACOS-{year}-{number:04d}'
        # Core lookup checks all codes without leaking out-of-scope projects.
        if not db.scalar(select(Project.__table__.c.id).where(Project.__table__.c.project_code == code)) and not db.get(ProjectCodeIssued, code):
            return code


def create_project(db, data):
    who = actor(db, data.pop("recorded_by"))
    if data["industry"] not in config.INDUSTRIES:
        raise ValueError("기준정보에 없는 산업군입니다")
    if db.scalar(select(Project.id).where(Project.project_code == data["project_code"])):
        raise QuoteError("duplicate_project", "이미 등록된 프로젝트 코드입니다", status=409)
    from app.db.models import ProjectCodeIssued
    if not data.get('project_code'):
        data['project_code'] = issue_project_code(db)
    if db.get(ProjectCodeIssued, data['project_code']):
        raise QuoteError('issued_code', '이미 발급된 프로젝트 코드는 재사용할 수 없습니다.', 409)
    db.add(ProjectCodeIssued(code=data['project_code']))
    p = Project(**data, status="active")
    db.add(p)
    db.flush()
    audit(db, p.id, who, "project.created", p.id, {"project_code": p.project_code})
    return project_row(p)


def delivery_risk(status, remaining, needed, promised, last, as_of):
    if status == 'cancelled':
        return '발주 취소'
    if remaining == 0:
        return '지연 입고' if last > needed else '입고 완료'
    if needed < as_of:
        return '납기 초과'
    if promised is None:
        return '납기 미확인'
    return '지연 예상' if promised > needed else '일정 내'


def purchase_row(p, as_of=None):
    received = sum((r.quantity for r in p.receipts), Decimal(0))
    remaining = Decimal('0.000') if p.status == 'cancelled' else p.quantity - received
    last = max((r.received_on for r in p.receipts), default=None)
    risk = delivery_risk(p.status, remaining, p.needed_on, p.promised_on, last, as_of or today())
    return {"id": p.id, "project_id": p.project_id, "reference": p.reference, "material": p.material,
            "supplier": p.supplier, "quantity": str(p.quantity), "received": str(received),
            "remaining": str(remaining), "unit": p.unit, "ordered_on": p.ordered_on.isoformat(),
            "needed_on": p.needed_on.isoformat(), "promised_on": p.promised_on.isoformat() if p.promised_on else None,
            "risk": risk, "status": p.status, "version": p.version, "is_synthetic": p.is_synthetic,
            "receipts": [{"id": r.id, "reference": r.reference, "quantity": str(r.quantity), "lot": r.lot,
                          "received_on": r.received_on.isoformat(), "recorded_by": r.recorded_by} for r in p.receipts]}


def add_purchase(db, project_id, data):
    p = project(db, project_id, lock=True)
    if db.scalar(select(PurchaseOrder.id).where(PurchaseOrder.project_id == p.id, PurchaseOrder.reference == data["reference"])):
        raise QuoteError("duplicate_purchase", "프로젝트 내 발주행 번호가 중복됩니다", status=409)
    data["recorded_by"] = actor(db, data["recorded_by"])
    row = PurchaseOrder(project_id=p.id, is_synthetic=p.is_synthetic, **data)
    db.add(row)
    db.flush()
    audit(db, p.id, data["recorded_by"], "purchase.created", row.id, {"reference": row.reference, "quantity": str(row.quantity)})
    return purchase_row(row)


def receive(db, purchase_id, data):
    p = db.scalar(select(PurchaseOrder).where(PurchaseOrder.id == purchase_id).with_for_update().execution_options(populate_existing=True))
    if p is None:
        raise not_found("발주행")
    require_project(db, p.project_id)
    if p.status == 'cancelled':
        raise QuoteError('cancelled_order', '취소된 발주행은 입고할 수 없습니다.', 409)
    if data["received_on"] > today():
        raise ValueError("실제 입고일은 미래일 수 없습니다")
    if data["received_on"] < p.ordered_on:
        raise ValueError("입고일은 발주일보다 앞설 수 없습니다")
    # 잠금을 취득한 뒤 새로 읽는다. identity map의 이전 receipts를 사용하지 않는다.
    receipts = list(db.scalars(select(GoodsReceipt).where(GoodsReceipt.purchase_id == p.id)))
    if any(r.reference == data["reference"] for r in receipts):
        raise QuoteError("duplicate_receipt", "같은 입고번호가 이미 처리되었습니다", status=409)
    received = sum((r.quantity for r in receipts), Decimal(0))
    if received + data["quantity"] > p.quantity:
        raise QuoteError("over_receipt", "누적 입고량이 발주량을 초과합니다", status=409)
    data["recorded_by"] = actor(db, data["recorded_by"])
    row = GoodsReceipt(purchase_id=p.id, supplier=p.supplier, is_synthetic=p.is_synthetic, **data)
    db.add(row)
    db.flush()
    audit(db, p.project_id, data["recorded_by"], "receipt.created", row.id,
          {"purchase_id": p.id, "quantity": str(row.quantity), "lot": row.lot})
    db.expire(p, ["receipts"])
    return purchase_row(p)


def fat_row(f, successor_ids=()):
    return {"id": f.id, "project_id": f.project_id, "item_code": f.item_code, "standard": f.standard,
            "product_code": f.product_code, "tested_on": f.tested_on.isoformat(), "result": f.result, "issue": f.issue, "action": f.action,
            "previous_id": f.previous_id, "is_latest": f.id not in successor_ids,
            "recorded_by": f.recorded_by, "is_synthetic": f.is_synthetic}


def add_fat(db, project_id, data):
    p = project(db, project_id, lock=True)
    if data["tested_on"] > today():
        raise ValueError("실제 시험일은 미래일 수 없습니다")
    if data["previous_id"]:
        prior = db.get(FatResult, data["previous_id"])
        if prior is None or prior.project_id != p.id or prior.item_code != data["item_code"]:
            raise ValueError("재시험은 같은 프로젝트와 시험항목의 이전 결과에 연결해야 합니다")
        if data.get("product_code") not in (None, prior.product_code):
            raise ValueError("재시험은 원래 시험의 제품과 일치해야 합니다")
        data["product_code"] = prior.product_code
        if prior.result != "FAIL":
            raise ValueError("재시험은 실패한 시험에만 연결할 수 있습니다")
        if db.scalar(select(FatResult.id).where(FatResult.previous_id == prior.id)):
            raise QuoteError("retest_exists", "이미 재시험이 있습니다. 최신 실패 결과를 선택하세요", status=409)
        if data["tested_on"] < prior.tested_on:
            raise ValueError("재시험일은 이전 시험일보다 앞설 수 없습니다")
        if data["standard"] != prior.standard:
            raise ValueError("시험 기준이 바뀌면 독립 시험으로 등록해야 합니다")
    data["recorded_by"] = actor(db, data["recorded_by"])
    row = FatResult(project_id=p.id, is_synthetic=p.is_synthetic, **data)
    db.add(row)
    db.flush()
    audit(db, p.id, data["recorded_by"], "fat.recorded", row.id,
          {"result": row.result, "item_code": row.item_code, "previous_id": row.previous_id})
    return fat_row(row)


_PUBLIC_AUDIT_FIELDS = frozenset({
    "project_code", "reference", "quantity", "lot", "result", "item_code", "previous_id",
    "source_fat_id", "equipment_code", "document_id", "revision", "sha256", "run_id", "element_id", "checked",
    "rows", "files",
})


def detail(db, project_id):
    from app.services.auth import can_read_quotes

    quote_access = can_read_quotes(db)
    p = project(db, project_id)
    purchases = list(db.scalars(select(PurchaseOrder).where(PurchaseOrder.project_id == p.id, PurchaseOrder.status != 'cancelled')
                               .options(selectinload(PurchaseOrder.receipts)).order_by(PurchaseOrder.id.desc())))
    fat = list(db.scalars(select(FatResult).where(FatResult.project_id == p.id).order_by(FatResult.id.desc())))
    successors = {f.previous_id for f in fat if f.previous_id}
    logs = db.scalars(select(OperationAudit).where(OperationAudit.project_id == p.id).order_by(OperationAudit.id.desc())).all()
    if not quote_access:
        logs = [a for a in logs if not a.action.startswith(("quote.", "prediction.", "budget.", "settlement.", "cost."))]
    return {"project": project_row(p), "purchases": [purchase_row(x) for x in purchases],
            "fat": [fat_row(f, successors) for f in fat],
            "quotes": [{"id": q.id, "version": q.version, "status": q.status}
                       | ({"amount": q.total_amount} if quote_access else {}) for q in p.quotes],
            "audit": [{"id": a.id, "at": a.created_at.isoformat(), "actor": a.actor,
                       "action": a.action, "entity_id": a.entity_id,
                       "details": a.details if quote_access else {
                           k: v for k, v in (a.details or {}).items()
                           if k in _PUBLIC_AUDIT_FIELDS and isinstance(v, (str, int, float, bool))
                       }} for a in logs]}


def require_no_operations(db, project_id):
    for model in (PurchaseOrder, FatResult, OperationAudit):
        if db.scalar(select(model.id).where(model.project_id == project_id).limit(1)):
            raise QuoteError("project_has_operations", "운영 이력이 있는 프로젝트는 삭제할 수 없습니다", status=409)


def overview(db: Session, include_synthetic=False):
    ps = projects(db, include_synthetic)
    ids = [p["id"] for p in ps]
    by_id = {p["id"]: p for p in ps}
    purchases = db.scalars(select(PurchaseOrder).where(PurchaseOrder.project_id.in_(ids), PurchaseOrder.status != 'cancelled').options(selectinload(PurchaseOrder.receipts))).all()
    fat = db.scalars(select(FatResult).where(FatResult.project_id.in_(ids))).all()
    successors = {f.previous_id for f in fat if f.previous_id}
    unresolved = [f for f in fat if f.id not in successors and f.result == "FAIL"]
    rows = [purchase_row(p) for p in purchases]
    risks = [r | {"project_code": by_id[r["project_id"]]["project_code"]} for r in rows
             if r["risk"] in ("납기 초과", "지연 예상")]
    return {"as_of": today().isoformat(), "include_synthetic": include_synthetic,
            "project_count": len(ps), "purchase_count": len(rows), "open_fails": len(unresolved),
            "delayed_purchases": risks,
            "unknown_delivery_count": sum(r["risk"] == "납기 미확인" for r in rows),
            "fat_issues": [fat_row(f) | {"project_code": by_id[f.project_id]["project_code"]} for f in unresolved],
            "kpis": [{"name": "제조리드타임", "baseline": 427, "target": 400, "unit": "시간", "actual": None},
                     {"name": "작업공수", "baseline": 835, "target": 780, "unit": "시간", "actual": None}],
            "capabilities": {"authentication": "로그인·역할·프로젝트 권한 적용", "rag": "미구현", "mes_pdm": "미연계", "plc": "미수집"}}
