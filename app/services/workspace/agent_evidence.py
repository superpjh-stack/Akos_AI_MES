"""Validate exact source IDs before returning stored evidence or accepting a decision."""
from urllib.parse import urlencode

from sqlalchemy import Integer, and_, cast, column, func, or_, select
from sqlalchemy.dialects.postgresql import JSONB

from app.api.workspace.policy import READ_ROLES, project_scope, require_area
from app.db.models import FatResult, GoodsReceipt, Project, PurchaseOrder
from app.db.workspace_models import EquipmentObservation, ProcessResult, WorkPlan
from app.services import operations
from app.services.quotes import QuoteError

SOURCES = {
    'goods_receipt': (GoodsReceipt, 'purchase', '입고', '/procurement/materials', {}),
    'purchase_order': (PurchaseOrder, 'purchase', '발주', '/procurement/orders', {}),
    'fat_result': (FatResult, 'fat', '시험', '/fat/results', {'latest_only': 'false'}),
    'work_plan': (WorkPlan, 'process', '작업 계획', '/process/results', {'tab': 'plans'}),
    'process_result': (ProcessResult, 'process', '작업 실적', '/process/results', {'tab': 'results'}),
    'equipment_observation': (EquipmentObservation, 'process', '설비 관측', '/process/monitoring', {'view': 'history'}),
}


def missing():
    return QuoteError('not_found', '요청한 기록을 찾을 수 없습니다.', 404)


def project(db, project_id, synthetic):
    row = operations.project(db, project_id)
    if row.is_synthetic and not synthetic:
        raise missing()
    return row


def source_link(kind, record_id, project_id, synthetic, preview_label=None, *, include_synthetic=False):
    _, _, label, path, extra = SOURCES[kind]
    id_key = 'receipt_id' if kind == 'goods_receipt' else 'record_id'
    params = {'project_id': project_id, id_key: record_id} | extra
    title = preview_label.removesuffix(' · 가상') if preview_label else f'{label} #{record_id}'
    if synthetic or include_synthetic:
        params['include_synthetic'] = 'true'
    return dict(kind=kind, id=record_id, project_id=project_id,
                is_synthetic=synthetic, label=title + (' · 가상' if synthetic else ''), href=path + '?' + urlencode(params))


def valid_sources(db, parent, synthetic):
    """Each saved ID must still resolve inside this project under the reader's current role."""
    ref = func.jsonb_array_elements(parent.evidence_ids).table_valued(column('value', JSONB)).alias('source')
    valid = []
    for kind, (model, area, *_rest) in SOURCES.items():
        if db.info['principal'].role not in READ_ROLES[area]:
            continue
        live = select(model.id).where(model.id == cast(ref.c.value['id'].astext, Integer))
        if model is GoodsReceipt:
            live = live.join(PurchaseOrder, PurchaseOrder.id == model.purchase_id).where(
                PurchaseOrder.project_id == parent.project_id)
            if not synthetic:
                live = live.where(~PurchaseOrder.is_synthetic)
        else:
            live = live.where(model.project_id == parent.project_id)
        if not synthetic:
            live = live.where(~model.is_synthetic)
        valid.append(and_(ref.c.value['kind'].astext == kind, live.correlate(ref, parent).exists()))
    return ~select(1).select_from(ref).where(~or_(*valid)).correlate(parent).exists()


def scoped(db, model, synthetic):
    query = select(model).join(Project, Project.id == model.project_id).where(project_scope(db, model.project_id))
    if not synthetic:
        query = query.where(~model.is_synthetic, ~Project.is_synthetic)
    return query


def resolve(db, project, refs, synthetic, *, labels=None):
    found = []
    for kind in dict.fromkeys(ref.kind for ref in refs):
        model, area, *_ = SOURCES[kind]
        require_area(db, area, False)
        ids = {ref.id for ref in refs if ref.kind == kind}
        query = select(model.id, model.is_synthetic).where(model.project_id == project.id, model.id.in_(ids))
        if not synthetic:
            query = query.where(~model.is_synthetic)
        rows = db.execute(query.order_by(model.id)).all()
        if len(rows) != len(ids):
            raise missing()
        for record_id, synth in rows:
            label = labels.get((kind, record_id)) if labels else None
            found.append(source_link(kind, record_id, project.id, project.is_synthetic or synth, label))
    return found


def choices(db, filters):
    from app.services.workspace.process_queries import _page

    p = project(db, filters.project_id, filters.include_synthetic)
    model, area, label, *_ = SOURCES[filters.kind]
    require_area(db, area, False)
    names = {'purchase_order': PurchaseOrder.reference, 'fat_result': FatResult.item_code,
             'process_result': ProcessResult.process_code, 'work_plan': WorkPlan.process_code,
             'equipment_observation': EquipmentObservation.equipment_code}
    title = func.concat(label, ' #', model.id, ' · ', names[filters.kind])
    q = select(model.id, title.label('label'), model.is_synthetic).where(model.project_id == p.id)
    if not filters.include_synthetic:
        q = q.where(~model.is_synthetic)
    if filters.search:
        q = q.where(title.icontains(filters.search, autoescape=True))
    if filters.choice_id:
        q = q.where(model.id == filters.choice_id)
    page = _page(db, q, filters, (model.id.desc(),))
    return page | {'items': [dict(id=r.id, label=r.label + (' · 가상' if r.is_synthetic or p.is_synthetic else ''))
                             for r in page['items']]}
