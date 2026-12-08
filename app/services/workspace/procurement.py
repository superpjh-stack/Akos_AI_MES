"""구매 발주 변경·취소와 프로젝트별 대체품 제안·검토."""
from datetime import UTC, datetime

from fastapi.encoders import jsonable_encoder
from sqlalchemy import select

from app.api.workspace.policy import actor, require_area, require_project
from app.db.models import DocumentVersion, PurchaseOrder
from app.db.workspace_models import MasterCode, MaterialSubstitute
from app.services.operations import audit, project, purchase_row
from app.services.quotes import QuoteError, not_found


def locked_record(db, model, row_id):
    table = model.__table__
    owner = db.scalar(select(table.c.project_id).where(table.c.id == row_id))
    if owner is None:
        raise not_found('기록')
    require_project(db, owner)
    return db.scalar(select(model).where(model.id == row_id).with_for_update().execution_options(populate_existing=True))


def change_order(db, row_id, data, cancel=False):
    # Receipts are immutable. Every quantity edit, cancellation and receipt insert
    # takes this order lock. MaterialUsage affects receipt stock only.
    row = locked_record(db, PurchaseOrder, row_id)
    if row.version != data.version or row.status == 'cancelled':
        raise QuoteError('version_conflict', '발주 상태가 변경되었습니다. 새로 조회하세요.', 409)
    db.expire(row, ['receipts'])
    received = sum(receipt.quantity for receipt in row.receipts)
    if received >= row.quantity:
        raise QuoteError('completed_order', '전량 입고된 발주는 납기 실적 보존을 위해 변경할 수 없습니다.', 409)
    before = purchase_row(row)
    if cancel:
        row.status = 'cancelled'
    else:
        changes = data.model_dump(exclude_unset=True, exclude={'version'})
        if 'quantity' in changes and changes['quantity'] < received:
            raise QuoteError('below_received', '발주량은 누적 입고량보다 작을 수 없습니다.', 409)
        for key in ('needed_on', 'promised_on'):
            if changes.get(key) is not None and changes[key] < row.ordered_on:
                raise QuoteError('invalid_date', '필요일·약속일은 발주일보다 앞설 수 없습니다.', 422)
        for key, value in changes.items():
            setattr(row, key, value)
    row.version += 1
    db.flush()
    after = purchase_row(row)
    action = 'cancelled' if cancel else 'updated'
    audit(db, row.project_id, actor(db), f'purchase.{action}', row.id,
          {'before': {k:v for k,v in before.items() if k != 'receipts'},
           'after': {k:v for k,v in after.items() if k != 'receipts'}})
    return after


def material_codes(db, p, original, candidate):
    if original == candidate:
        raise QuoteError('self_substitute', '원품과 후보는 서로 다른 품목이어야 합니다.', 422)
    query = select(MasterCode).where(MasterCode.group == 'item', MasterCode.active,
                                      MasterCode.code.in_([original, candidate]))
    if not p.is_synthetic:
        query = query.where(~MasterCode.is_synthetic)
    codes = {r.code: r for r in db.scalars(query.order_by(MasterCode.id).with_for_update()
                                           .execution_options(populate_existing=True))}
    if len(codes) != 2:
        raise QuoteError('invalid_code', '사용 중인 품목 코드를 선택하세요.', 422)
    return codes[original], codes[candidate]


def approved_document(db, p, version_id):
    doc = locked_record(db, DocumentVersion, version_id)
    if doc.project_id != p.id:
        raise QuoteError('project_forbidden', '같은 프로젝트의 문서 버전을 선택하세요.', 403)
    if doc.review_status != 'approved' or (doc.is_synthetic and not p.is_synthetic):
        raise QuoteError('unapproved_document', '이 프로젝트의 승인된 근거 문서를 선택하세요.', 422)
    return doc


def substitute_data(row):
    return jsonable_encoder({col.key: getattr(row, col.key) for col in row.__table__.columns})


def propose(db, data, row_id=None):
    row = locked_record(db, MaterialSubstitute, row_id) if row_id is not None else None
    before = None
    if row is not None:
        if row.version != data.version:
            raise QuoteError('version_conflict', '제안이 변경되었습니다. 새로 조회하세요.', 409)
        if row.project_id != data.project_id:
            raise QuoteError('project_forbidden', '제안의 프로젝트는 변경할 수 없습니다.', 403)
        before = substitute_data(row)
    p = project(db, data.project_id)
    original, candidate = material_codes(db, p, data.original_code, data.candidate_code)
    doc = approved_document(db, p, data.evidence_document_version_id)
    values = data.model_dump(exclude={'version'}) | dict(
        original_id=original.id, candidate_id=candidate.id, original_spec=original.specification,
        candidate_spec=candidate.specification, is_synthetic=p.is_synthetic,
    )
    if row is None:
        row = MaterialSubstitute(**values, recorded_by=actor(db))
        db.add(row)
    else:
        for key, value in values.items():
            setattr(row, key, value)
        row.status, row.reviewer, row.reviewed_at, row.review_note = 'proposed', None, None, None
        row.version += 1
    db.flush()
    after = substitute_data(row)
    action = 'substitute.revised' if before else 'substitute.proposed'
    audit(db, p.id, actor(db), action, row.id, {'before': before, 'after': after})
    return after | {'document_label': doc.filename}


def review(db, row_id, data):
    require_area(db, 'decisions', write=True)
    row = locked_record(db, MaterialSubstitute, row_id)
    if row.status != 'proposed' or row.version != data.version:
        raise QuoteError('version_conflict', '이미 검토되었거나 버전이 변경되었습니다.', 409)
    p = project(db, row.project_id)
    if data.status == 'approved':
        original, candidate = material_codes(db, p, row.original_code, row.candidate_code)
        if (original.id, candidate.id, original.specification, candidate.specification) != (
            row.original_id, row.candidate_id, row.original_spec, row.candidate_spec,
        ):
            raise QuoteError('spec_changed', '품목이나 규격이 변경되었습니다. 새 비교안을 등록하세요.', 409)
        approved_document(db, p, row.evidence_document_version_id)
    before = substitute_data(row)
    row.status, row.review_note = data.status, data.review_note
    row.reviewer, row.reviewed_at = actor(db), datetime.now(UTC)
    row.version += 1
    db.flush()
    after = substitute_data(row)
    audit(db, p.id, row.reviewer, f'substitute.{row.status}', row.id, {'before':before, 'after':after})
    return after
