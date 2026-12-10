"""선택한 프로젝트·날짜 범위의 발주, 납기 근거와 실제 LOT 투입."""
from sqlalchemy import Date, Text, case, cast, func, literal, or_, select
from sqlalchemy.dialects.postgresql import aggregate_order_by

from app.api.workspace.policy import project_scope
from app.db.models import DocumentVersion, GoodsReceipt, Project, PurchaseOrder
from app.db.workspace_models import MasterCode, MaterialSubstitute, MaterialUsage, ProcessResult
from app.services import operations
from app.services.quotes import QuoteError
from app.services.workspace.fat import references as project_references
from app.services.workspace.process_queries import _dates, _project_filters


def snapshot_page(db, rows, filters, ordered_names, extras=None, *, ascending=()):
    """Return the count, ordered evidence page and optional aggregates in one snapshot."""
    ordering = [rows.c[name].asc() if name in ascending else rows.c[name].desc() for name in ordered_names]
    page = select(rows).order_by(*ordering).offset((filters.page - 1)*filters.page_size).limit(filters.page_size).subquery()
    page_order = [page.c[name].asc() if name in ascending else page.c[name].desc() for name in ordered_names]
    items = select(func.jsonb_agg(aggregate_order_by(func.to_jsonb(page.table_valued()), *page_order))).scalar_subquery()
    query = select(items.label('items'), select(func.count()).select_from(rows).scalar_subquery().label('total'))
    for name, expr in (extras or {}).items():
        query = query.add_columns(expr.label(name))
    result = dict(db.execute(query).mappings().one())
    return result | {'items': result['items'] or [], 'page': filters.page, 'page_size': filters.page_size}


def order_rows(db, f, risks=False, *, collect_sources=False):
    o, r = PurchaseOrder, GoodsReceipt
    day = operations.today()
    conditions = _project_filters(db, o.project_id, f) + _dates(o.needed_on, f, timestamp=False)
    if not f.include_synthetic:
        conditions += [~o.is_synthetic, ~Project.is_synthetic]
    if f.needed_on:
        conditions.append(o.needed_on == f.needed_on)
    if f.project_code:
        conditions.append(Project.project_code.icontains(f.project_code, autoescape=True))
    if risks:
        conditions.append(o.status != 'cancelled')
    if f.status:
        conditions.append(o.status == f.status)
    if f.supplier:
        conditions.append(o.supplier.icontains(f.supplier, autoescape=True))
    if f.material:
        conditions.append(o.material.icontains(f.material, autoescape=True))
    if f.record_id:
        conditions.append(o.id == f.record_id)
    receipt_conditions = [r.purchase_id == o.id]
    if not f.include_synthetic:
        receipt_conditions.append(~r.is_synthetic)
    receipt_totals = select(func.coalesce(func.sum(r.quantity), 0).label('received'),
                            func.max(r.received_on).label('last'),
                            func.count().filter(r.is_synthetic).label('synthetic_receipts')).where(*receipt_conditions).lateral()
    received, last = receipt_totals.c.received, receipt_totals.c.last
    remaining = case((o.status == 'cancelled', 0), else_=o.quantity - received)
    risk = case((o.status == 'cancelled', '발주 취소'),
                ((remaining == 0) & (last > o.needed_on), '지연 입고'), (remaining == 0, '입고 완료'),
                (o.needed_on < day, '납기 초과'), (o.promised_on.is_(None), '납기 미확인'),
                (o.promised_on > o.needed_on, '지연 예상'), else_='일정 내')
    delay = case((o.status == 'cancelled', None), (remaining == 0, func.greatest(0, last - o.needed_on)),
                 else_=func.greatest(0, literal(day, Date) - o.needed_on))
    query = select(o.id, o.reference, o.project_id, Project.project_code, o.material, o.supplier, o.unit,
                   o.ordered_on, o.needed_on, o.promised_on, o.status, o.version,
                   or_(o.is_synthetic, Project.is_synthetic).label('is_synthetic'), receipt_totals.c.synthetic_receipts,
                   cast(o.quantity, Text).label('quantity'), cast(received, Text).label('received'),
                   cast(cast(remaining, o.quantity.type), Text).label('remaining'), last.label('last_received_on'),
                   risk.label('risk'), delay.label('delay_days')
                   ).join(Project, Project.id == o.project_id).join(receipt_totals, literal(True)).where(*conditions)
    if risks:
        query = query.add_columns(case((risk == '납기 초과', 5), (risk == '지연 예상', 4),
                                       (risk == '납기 미확인', 3), (risk == '일정 내', 2),
                                       else_=1).label('risk_priority'))
    rows = query.cte('orders')
    extras = {}
    if collect_sources:
        # Eligibility depends on receipt totals even when the order is fully received.
        orders = select(literal('purchase_order').label('kind'), rows.c.id, rows.c.is_synthetic)
        receipts = select(literal('goods_receipt'), r.id, (rows.c.is_synthetic | r.is_synthetic)).join_from(
            rows, r, r.purchase_id == rows.c.id)
        if not f.include_synthetic:
            receipts = receipts.where(~r.is_synthetic)
        refs = orders.union_all(receipts).subquery()
        extras['source_ids'] = select(func.jsonb_agg(aggregate_order_by(
            func.to_jsonb(refs.table_valued()), refs.c.kind.desc(), refs.c.id.desc()))).scalar_subquery()
    if risks:
        extras['summary'] = select(func.jsonb_build_object(
            'total', func.count(),
            'overdue', func.count().filter(rows.c.risk == '납기 초과'),
            'expected', func.count().filter(rows.c.risk == '지연 예상'),
            'unknown', func.count().filter(rows.c.risk == '납기 미확인'),
        )).select_from(rows).scalar_subquery()
    if f.risk:
        rows = select(rows).where(rows.c.risk == f.risk).cte('filtered_orders')
    if risks:
        supplier = select(rows.c.supplier, func.count().label('orders'),
                          func.count().filter(rows.c.is_synthetic).label('synthetic_orders'),
                          func.count().filter(rows.c.synthetic_receipts > 0).label('orders_with_synthetic_receipts'),
                          func.count().filter(rows.c.risk.in_(['입고 완료','지연 입고'])).label('completed'),
                          func.count().filter(rows.c.risk == '지연 입고').label('late_completed'),
                          func.count().filter(rows.c.risk == '납기 초과').label('overdue'),
                          func.count().filter(rows.c.promised_on.is_(None)).label('missing_promises')
                          ).group_by(rows.c.supplier).subquery()
        extras['suppliers'] = select(func.jsonb_agg(aggregate_order_by(
            func.to_jsonb(supplier.table_valued()), supplier.c.supplier))).scalar_subquery()
    result = snapshot_page(db, rows, f, ('risk_priority', 'needed_on', 'id') if risks else ('needed_on', 'id'),
                           extras, ascending=('needed_on',) if risks else ())
    if risks:
        # Keep ordering metadata internal; both screens expose the same order record.
        for item in result['items']:
            item.pop('risk_priority', None)
        result.update(as_of=day, suppliers=result['suppliers'] or [])
    return result


def material_history(db, f):
    o, r, u, result = PurchaseOrder, GoodsReceipt, MaterialUsage, ProcessResult
    conditions = _project_filters(db, o.project_id, f) + _dates(r.received_on, f, timestamp=False)
    synthetic = or_(o.is_synthetic, r.is_synthetic, Project.is_synthetic)
    if not f.include_synthetic:
        conditions.append(~synthetic)
    supplier = func.coalesce(r.supplier, o.supplier)
    for value, column in ((f.supplier, supplier), (f.material, o.material), (f.lot, r.lot)):
        if value:
            conditions.append(column.icontains(value, autoescape=True))
    if f.record_id:
        conditions.append(o.id == f.record_id)
    if f.receipt_id is not None:
        conditions.append(r.id == f.receipt_id)
    linked = select(func.coalesce(func.sum(u.quantity).filter(u.cancelled_at.is_(None)), 0).label('used'),
                    func.jsonb_agg(aggregate_order_by(func.jsonb_build_object(
                        'id', u.id, 'result_id', result.id, 'process_code', result.process_code, 'result_lot', result.lot,
                        'quantity', cast(u.quantity, Text), 'started_at', result.started_at, 'cancelled_at', u.cancelled_at,
                    ), result.started_at, u.id)).label('usages')).join(result, result.id == u.result_id).where(
                        u.receipt_id == r.id, u.project_id == o.project_id, result.project_id == o.project_id)
    if not f.include_synthetic:
        linked = linked.where(~u.is_synthetic, ~result.is_synthetic)
    uses = linked.correlate(o, r).lateral()
    rows = select(r.id, o.id.label('order_id'), o.project_id, Project.project_code, o.material, supplier.label('supplier'),
                  o.reference.label('order_reference'), o.status.label('order_status'), o.ordered_on,
                  r.reference.label('receipt_reference'), r.received_on, r.lot, r.recorded_by,
                  cast(r.quantity, Text).label('quantity'), o.unit, cast(uses.c.used, Text).label('used'),
                  cast(r.quantity - uses.c.used, Text).label('remaining'), uses.c.usages, synthetic.label('is_synthetic')
                  ).select_from(r).join(o, o.id == r.purchase_id).join(Project, Project.id == o.project_id
                  ).join(uses, literal(True)).where(*conditions).cte()
    return snapshot_page(db, rows, f, ('received_on', 'id'))


def substitutes(db, f):
    m, d = MaterialSubstitute, DocumentVersion
    conditions = _project_filters(db, m.project_id, f) + _dates(m.created_at, f, timestamp=True)
    if not f.include_synthetic:
        conditions += [~m.is_synthetic, ~Project.is_synthetic, ~d.is_synthetic]
    if f.status:
        conditions.append(m.status == f.status)
    if f.supplier:
        conditions.append(m.supplier.icontains(f.supplier, autoescape=True))
    if f.material:
        conditions.append(or_(*(column.icontains(f.material, autoescape=True) for column in (
            m.original_code, m.candidate_code, m.original_spec, m.candidate_spec))))
    rows = select(*m.__table__.columns, Project.project_code, d.filename.label('document_label'),
                  d.review_status.label('document_status')).select_from(m).join(
                      d, (d.id == m.evidence_document_version_id) & (d.project_id == m.project_id)
                  ).join(Project, Project.id == m.project_id).where(*conditions).cte()
    return snapshot_page(db, rows, f, ('created_at', 'id'))


def references(db, f, kind):
    if kind == 'projects':
        return project_references(db, f, kind)
    if f.project_id is None:
        raise QuoteError('project_required', '프로젝트를 선택하세요.', 422)
    p = operations.project(db, f.project_id)
    if kind == 'items':
        m = MasterCode
        label = func.concat(m.code, ' · ', m.label, ' · ', func.coalesce(m.specification, '규격 미수집'))
        query = select(m.code.label('id'), label.label('label')).where(m.active, m.group == 'item')
        key = m.code
    else:
        m = DocumentVersion
        label = func.concat(m.filename, ' · 개정 ', m.revision)
        query = select(m.id, label.label('label')).where(m.project_id == p.id, project_scope(db, m.project_id),
                                                         m.review_status == 'approved')
        key = cast(m.id, Text)
    if not p.is_synthetic or not f.include_synthetic:
        query = query.where(~m.is_synthetic)
    if p.is_synthetic and not f.include_synthetic:
        query = query.where(literal(False))
    if f.search:
        query = query.where(label.icontains(f.search, autoescape=True))
    if f.choice_id:
        query = query.where(key == f.choice_id)
    return snapshot_page(db, query.cte(), f, ('label','id'))
