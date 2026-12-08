"""공정 기록의 버전 관리와 입고 LOT 재고 검증."""

from datetime import datetime
from decimal import Decimal

from sqlalchemy import func, select

from app.api.workspace.policy import actor, require_project
from app.api.workspace.process_contracts import ConditionOut, PlanOut, ResultOut, UsageOut
from app.db.models import DocumentVersion, GoodsReceipt, Project, PurchaseOrder
from app.db.workspace_models import MasterCode, MaterialUsage, ProcessResult, WorkCondition, WorkPlan, WorkStandard
from app.services import auth
from app.services.operations import audit
from app.services.quotes import QuoteError
from app.services.workspace.master import SEOUL, locked_work_standard, work_standard_on

MODELS = {
    'plans': WorkPlan, 'results': ProcessResult, 'conditions': WorkCondition, 'material-usages': MaterialUsage,
}
OUTPUTS = {WorkPlan: PlanOut, ProcessResult: ResultOut, WorkCondition: ConditionOut, MaterialUsage: UsageOut}


def reject(code, message, status=409):
    raise QuoteError(code, message, status)


def same_project(actual_id, expected_id):
    if actual_id != expected_id:
        reject('project_forbidden', '같은 프로젝트의 기록을 선택하세요.', 403)


def _locked(db, model, row_id, project_id=None):
    # Resolve only the owning ID with Core so even filtered references get an explicit scope check.
    table = model.__table__
    owner = db.scalar(select(table.c.project_id).where(table.c.id == row_id))
    if owner is None:
        reject('not_found', '공정 기록을 찾을 수 없습니다.', 404)
    require_project(db, owner)
    if project_id is not None:
        same_project(owner, project_id)
    return db.scalar(select(model).where(model.id == row_id).with_for_update().execution_options(populate_existing=True))


def _versioned(db, model, row_id, version):
    row = _locked(db, model, row_id)
    if row.version != version or row.cancelled_at or getattr(row, 'superseded_at', None):
        reject('version_conflict', '현재 편집할 수 있는 버전을 다시 조회하세요.')
    return row


def _active(row):
    if row.cancelled_at:
        reject('cancelled_reference', '취소된 기록을 사용할 수 없습니다.')


def _process_unit(db, data, row):
    code = db.scalar(select(MasterCode).where(
        MasterCode.group == 'process', MasterCode.code == data['process_code'],
    ))
    # Existing callers can use process codes before a master catalog is populated.
    if code is not None:
        keeps_code = row is not None and row.process_code == code.code
        if not code.active and not keeps_code:
            reject('inactive_process_code', '사용 중인 공정 코드를 선택하세요.', 422)
        if code.unit and code.unit != data['unit']:
            reject('unit_mismatch', '공정 기준 단위와 일치해야 합니다.', 422)


def _plan_children(db, plan):
    return select(ProcessResult.id).where(
        ProcessResult.plan_id == plan.id, ProcessResult.cancelled_at.is_(None),
    ).limit(1)


def _result_children(db, result):
    return select(MaterialUsage.id).where(
        MaterialUsage.result_id == result.id, MaterialUsage.cancelled_at.is_(None),
    ).limit(1)


def _plan_values(db, data, project_id, row):
    _process_unit(db, data, row)
    if row is not None and db.scalar(_plan_children(db, row)) is not None:
        if (data['process_code'], data['unit']) != (row.process_code, row.unit):
            reject('plan_in_use', '실적이 연결된 계획의 공정이나 단위를 변경할 수 없습니다.')


def _result_values(db, data, project_id, row):
    _process_unit(db, data, row)
    if data['plan_id'] is not None:
        plan = _locked(db, WorkPlan, data['plan_id'], project_id)
        _active(plan)
        if (plan.process_code, plan.unit) != (data['process_code'], data['unit']):
            reject('plan_mismatch', '계획과 같은 공정 코드 및 단위를 입력하세요.', 422)
        data['is_synthetic'] |= plan.is_synthetic
    if row is not None and db.scalar(_result_children(db, row)) is not None:
        # Stock movement timestamps and output LOT identity stay consistent with production.
        if any(data[key] != getattr(row, key) for key in ('started_at', 'lot', 'process_code')):
            reject('result_in_use', '자재가 투입된 실적의 시작 시각, LOT 또는 공정을 변경할 수 없습니다.')


def _condition_values(db, data, project_id, row):
    standard = locked_work_standard(db, data['standard_id'])
    on = data['applied_on']
    # Real execution uses the real revision stream. Synthetic entries may also use synthetic standards.
    include_synthetic = data['is_synthetic'] or standard.is_synthetic
    if not db.scalar(select(WorkStandard.id).where(
        WorkStandard.id == standard.id, work_standard_on(on, include_synthetic=include_synthetic),
    )):
        reject('standard_not_applicable', '적용일에 유효한 승인 작업표준 개정을 선택하세요.', 422)
    if standard.process_code != data['process_code'] or (
        data['part_code'] is not None and standard.product_code != data['part_code']
    ):
        reject('standard_mismatch', '작업표준과 공정 및 부품 코드가 일치해야 합니다.', 422)
    if standard.document_version_id is not None:
        document = DocumentVersion.__table__
        owner = db.scalar(select(document.c.project_id).where(document.c.id == standard.document_version_id))
        require_project(db, owner)
        same_project(owner, project_id)
    data['is_synthetic'] |= standard.is_synthetic


def receipt_query():
    return select(GoodsReceipt, PurchaseOrder).join(PurchaseOrder, PurchaseOrder.id == GoodsReceipt.purchase_id)


def _locked_receipts(db, receipt_ids, project_id):
    result = {}
    receipt, purchase = GoodsReceipt.__table__, PurchaseOrder.__table__
    for receipt_id in sorted(receipt_ids):
        owner = db.scalar(select(purchase.c.project_id).join(
            receipt, receipt.c.purchase_id == purchase.c.id,
        ).where(receipt.c.id == receipt_id))
        if owner is None:
            reject('not_found', '입고 LOT를 찾을 수 없습니다.', 404)
        require_project(db, owner)
        same_project(owner, project_id)
        result[receipt_id] = db.execute(
            receipt_query().where(GoodsReceipt.id == receipt_id).with_for_update(of=GoodsReceipt)
        ).one()
    return result


def used_quantity(receipt_id):
    return select(func.coalesce(func.sum(MaterialUsage.quantity), 0)).where(
        MaterialUsage.receipt_id == receipt_id, MaterialUsage.cancelled_at.is_(None),
    )


def _usage_values(db, data, project_id, row):
    result_ids = {data['result_id'], row.result_id} if row else {data['result_id']}
    results = {key: _locked(db, ProcessResult, key, project_id) for key in sorted(result_ids)}
    result = results[data['result_id']]
    _active(result)

    receipt_ids = {data['receipt_id'], row.receipt_id} if row else {data['receipt_id']}
    receipts = _locked_receipts(db, receipt_ids, project_id)
    receipt, purchase = receipts[data['receipt_id']]
    if data['unit'] != purchase.unit:
        reject('unit_mismatch', '입고 LOT와 동일한 단위를 사용하세요.', 422)
    if receipt.received_on > result.started_at.astimezone(SEOUL).date():
        reject('usage_before_receipt', '작업 시작일 이전에 입고된 LOT를 선택하세요.', 422)

    is_synthetic = bool(receipt.is_synthetic or purchase.is_synthetic or data['is_synthetic'])
    if is_synthetic != result.is_synthetic:
        reject('stock_provenance_mismatch', '실적과 입고 LOT의 가상 데이터 구분이 일치해야 합니다.', 422)
    data['is_synthetic'] = is_synthetic

    used = used_quantity(receipt.id)
    if row is not None:
        used = used.where(MaterialUsage.id != row.id)
    if (db.scalar(used) or Decimal(0)) + data['quantity'] > receipt.quantity:
        reject('insufficient_stock', '입고 LOT의 사용 가능한 수량을 초과했습니다.')


VALIDATORS = {
    WorkPlan: _plan_values, ProcessResult: _result_values, WorkCondition: _condition_values,
    MaterialUsage: _usage_values,
}


def payload(db, row, reference=None):
    output = OUTPUTS[type(row)]
    if isinstance(row, WorkCondition):
        standard = reference if reference is not None else db.get(WorkStandard, row.standard_id)
        return output.model_validate({
            **_columns(row), 'standard_code': standard.code, 'standard_revision': standard.revision,
        })
    if isinstance(row, MaterialUsage):
        receipt, purchase = reference if reference is not None else db.execute(receipt_query().where(
            GoodsReceipt.id == row.receipt_id,
        )).one()
        return output.model_validate({
            **_columns(row), 'lot': receipt.lot, 'receipt_reference': receipt.reference,
            'purchase_reference': purchase.reference,
        })
    return output.model_validate(row)


def _columns(row):
    return {column.key: getattr(row, column.key) for column in row.__table__.columns}


def _snapshot(db, row, data):
    snapshot = data.model_dump(mode='json')
    if isinstance(row, MaterialUsage):
        result = db.get(ProcessResult, row.result_id)
        snapshot.update(process_code=result.process_code, operator=result.operator,
                        equipment_code=result.equipment_code, part_code=result.part_code, result_lot=result.lot)
    return snapshot


def _save(db, kind, row, action, before):
    db.flush()
    after = payload(db, row)
    snapshot = _snapshot(db, row, after)
    details = {'before': before, 'after': snapshot}
    audit(db, row.project_id, actor(db), f'process.{kind}.{action}', row.id, details)
    return after


def save(db, kind, body, row_id=None):
    require_project(db, body.project_id)
    project = db.get(Project, body.project_id)
    if project is None:
        reject('not_found', '프로젝트를 찾을 수 없습니다.', 404)
    model = MODELS[kind]
    row = _versioned(db, model, row_id, body.version) if row_id is not None else None
    if row is not None:
        same_project(row.project_id, body.project_id)
    data = body.model_dump(exclude={'version'})
    data.update(is_synthetic=project.is_synthetic, recorded_by=actor(db))
    VALIDATORS[model](db, data, body.project_id, row)
    if isinstance(row, ProcessResult) and row.is_synthetic != data['is_synthetic']:
        if db.scalar(_result_children(db, row)) is not None:
            reject('result_in_use', '자재가 투입된 실적의 가상 여부를 변경할 수 없습니다.')
    before = _snapshot(db, row, payload(db, row)) if row is not None else None

    if row is None:
        row = model(**data)
        db.add(row)
        action = 'created'
    elif model is WorkCondition:
        row.superseded_at = datetime.now(SEOUL)
        row.version += 1
        row = WorkCondition(**data, previous_id=row.id, revision=row.revision + 1)
        db.add(row)
        action = 'revised'
    else:
        for key, value in data.items():
            setattr(row, key, value)
        row.version += 1
        action = 'updated'
    return _save(db, kind, row, action, before)


def cancel(db, kind, row_id, version):
    row = _versioned(db, MODELS[kind], row_id, version)
    if isinstance(row, WorkPlan) and db.scalar(_plan_children(db, row)) is not None:
        reject('plan_in_use', '연결된 실적을 먼저 취소하세요.')
    if isinstance(row, ProcessResult) and db.scalar(_result_children(db, row)) is not None:
        reject('result_in_use', '실적의 자재 투입을 먼저 취소하세요.')
    if isinstance(row, MaterialUsage):
        _locked(db, ProcessResult, row.result_id, row.project_id)
        _locked_receipts(db, {row.receipt_id}, row.project_id)
    before = _snapshot(db, row, payload(db, row))
    row.cancelled_at = auth.utcnow()
    row.version += 1
    return _save(db, kind, row, 'cancelled', before)
