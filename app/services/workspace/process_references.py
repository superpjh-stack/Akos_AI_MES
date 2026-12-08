"""Searchable process editor references filtered by ownership before pagination."""

from sqlalchemy import Text, cast, or_, select

from app.api.workspace.policy import require_project
from app.api.workspace.process_contracts import ReferenceOut
from app.db.models import DocumentVersion, GoodsReceipt, Project, PurchaseOrder
from app.db.workspace_models import ProcessResult, WorkPlan, WorkStandard
from app.services.workspace.master import work_standard_on
from app.services.workspace.process import reject, used_quantity
from app.services.workspace.process_queries import _page, _receipts


def _search(query, search, *columns):
    if search:
        return query.where(or_(*(cast(column, Text).icontains(search, autoescape=True) for column in columns)))
    return query


def references(db, kind, filters):
    require_project(db, filters.project_id)
    project = db.get(Project, filters.project_id)
    if project is None:
        reject('not_found', '프로젝트를 찾을 수 없습니다.', 404)
    if kind == 'standards':
        return _standards(db, project, filters)
    if kind == 'receipts':
        return _stock(db, filters)
    return _work(db, kind, filters)


def _standards(db, project, filters):
    if filters.applied_on is None or filters.process_code is None:
        reject('missing_standard_context', '공정 코드와 적용일을 입력하세요.', 422)
    model = WorkStandard
    document = select(DocumentVersion.id).where(DocumentVersion.project_id == project.id)
    include_synthetic = or_(project.is_synthetic, model.is_synthetic)
    query = select(model).where(
        model.process_code == filters.process_code,
        or_(model.document_version_id.is_(None), model.document_version_id.in_(document)),
        work_standard_on(filters.applied_on, include_synthetic=include_synthetic),
    )
    if not filters.include_synthetic:
        query = query.where(~model.is_synthetic)
    if filters.part_code:
        query = query.where(model.product_code == filters.part_code)
    query = _search(query, filters.search, model.id, model.code, model.product_code)
    page = _page(db, query, filters, (model.code, model.id), records=True)
    page['items'] = [ReferenceOut(id=row.id, label=(
        f'{row.code} · 개정 {row.revision} · {row.product_code}' + (' · 가상' if row.is_synthetic else '')
    )) for row in page['items']]
    return page


def _stock(db, filters):
    query, synthetic = _receipts(db, filters)
    remaining = GoodsReceipt.quantity - used_quantity(GoodsReceipt.id).correlate(GoodsReceipt).scalar_subquery()
    query = _search(query.where(remaining > 0).add_columns(remaining, synthetic), filters.search,
                    GoodsReceipt.id, GoodsReceipt.lot, GoodsReceipt.reference, PurchaseOrder.material)
    page = _page(db, query, filters, (GoodsReceipt.received_on.desc(), GoodsReceipt.id.desc()))
    page['items'] = [ReferenceOut(
        id=receipt.id, unit=order.unit,
        label=f'{receipt.lot} · {receipt.reference} · 잔량 {remaining} {order.unit}' + (' · 가상' if synthetic else ''),
    ) for receipt, order, remaining, synthetic in page['items']]
    return page


def _work(db, kind, filters):
    model = WorkPlan if kind == 'plans' else ProcessResult
    query = select(model).where(model.project_id == filters.project_id, model.cancelled_at.is_(None))
    if not filters.include_synthetic:
        query = query.where(~model.is_synthetic)
    columns = [model.id, model.process_code, model.part_code]
    if model is ProcessResult:
        columns.append(model.lot)
    query = _search(query, filters.search, *columns)
    date = model.due_on if model is WorkPlan else model.started_at
    page = _page(db, query, filters, (date.desc(), model.id.desc()), records=True)
    page['items'] = [ReferenceOut(
        id=row.id, unit=row.unit, process_code=row.process_code,
        label=f'#{row.id} · {row.process_code}'
              + (f' · {row.due_on}' if model is WorkPlan else f' · {row.lot}' if row.lot else '')
              + (' · 가상' if row.is_synthetic else ''),
    ) for row in page['items']]
    return page
