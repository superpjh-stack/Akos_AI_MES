"""공정 검색, LOT 이동 타임라인 및 계획·실적 비교."""

from datetime import datetime
from urllib.parse import urlencode

from sqlalchemy import Boolean, Date, DateTime, and_, cast, false, func, literal, or_, select, union_all
from sqlalchemy.dialects.postgresql import JSONB

from app.api.workspace.contracts import Evidence, Metric, SeriesPoint
from app.api.workspace.policy import project_scope, require_project
from app.api.workspace.process_contracts import ProcessAnalysis, ReceiptOut
from app.db.models import GoodsReceipt, OperationAudit, Project, PurchaseOrder
from app.db.workspace_models import MaterialUsage, ProcessResult, WorkCondition, WorkPlan, WorkStandard
from app.services.workspace.master import SEOUL
from app.services.workspace.metric_queries import completion_cutoff, ordered_json_query
from app.services.workspace.process import MODELS, payload, receipt_query, used_quantity

ASSIGNMENTS = ('process_code', 'operator', 'equipment_code', 'part_code')
DATES = {
    WorkPlan: WorkPlan.due_on, ProcessResult: ProcessResult.started_at,
    WorkCondition: WorkCondition.applied_on, MaterialUsage: ProcessResult.started_at,
}


def _project_filters(db, column, filters):
    if filters.project_id is not None:
        require_project(db, filters.project_id)
        return [project_scope(db, column), column == filters.project_id]
    return [project_scope(db, column)]


def _dates(column, filters, *, timestamp):
    if timestamp:
        column = cast(func.timezone('Asia/Seoul', column), Date)
    conditions = []
    if filters.start:
        conditions.append(column >= filters.start)
    if filters.end:
        conditions.append(column <= filters.end)
    return conditions


def _page(db, query, filters, order, *, records=False):
    total = db.scalar(select(func.count()).select_from(query.order_by(None).subquery()))
    query = query.order_by(*order).offset((filters.page - 1) * filters.page_size).limit(filters.page_size)
    return {'items': list(db.scalars(query) if records else db.execute(query)),
            'total': total, 'page': filters.page, 'page_size': filters.page_size}


def _filtered_records(db, model, filters):
    query = select(model)
    assignment = model
    if model is MaterialUsage:
        query = query.join(ProcessResult, ProcessResult.id == model.result_id).join(
            GoodsReceipt, GoodsReceipt.id == model.receipt_id,
        )
        assignment = ProcessResult
    conditions = _project_filters(db, model.project_id, filters)
    if filters.record_id is not None:
        conditions.append(model.id == filters.record_id)
    if filters.plan_id is not None:
        conditions.append(assignment.plan_id == filters.plan_id if model is ProcessResult else false())
    if not filters.include_synthetic:
        conditions.append(~model.is_synthetic)
    conditions += _dates(DATES[model], filters, timestamp=model in (MaterialUsage, ProcessResult))
    for key in ASSIGNMENTS:
        value = getattr(filters, key)
        if value is not None:
            conditions.append(getattr(assignment, key) == value)
    if filters.lot:
        if model is MaterialUsage:
            conditions.append(or_(GoodsReceipt.lot == filters.lot, ProcessResult.lot == filters.lot))
        elif model is ProcessResult:
            consumed = select(MaterialUsage.id).join(GoodsReceipt, GoodsReceipt.id == MaterialUsage.receipt_id)
            consumed = consumed.where(
                MaterialUsage.result_id == model.id, MaterialUsage.cancelled_at.is_(None),
                GoodsReceipt.lot == filters.lot, project_scope(db, MaterialUsage.project_id),
            )
            if not filters.include_synthetic:
                consumed = consumed.where(~MaterialUsage.is_synthetic)
            conditions.append(or_(model.lot == filters.lot, consumed.exists()))
        elif model is WorkPlan:
            by_lot = _filtered_records(db, ProcessResult, filters).with_only_columns(ProcessResult.plan_id)
            conditions.append(model.id.in_(by_lot.where(ProcessResult.cancelled_at.is_(None))))
        else:
            conditions.append(false())
    return query.where(*conditions)


def rows(db, kind, filters):
    model = MODELS[kind]
    query = _filtered_records(db, model, filters)
    extras = {}
    if model is WorkCondition:
        current = and_(model.cancelled_at.is_(None), model.superseded_at.is_(None))
        outside = or_(model.value < model.lower, model.value > model.upper)
        missing = and_(model.lower.is_(None), model.upper.is_(None))
        active = query.where(current).subquery()
        extras['summary'] = dict(db.execute(select(
            func.count().label('current'),
            func.count().filter(or_(active.c.value < active.c.lower, active.c.value > active.c.upper)).label('outside'),
            func.count().filter(and_(active.c.lower.is_(None), active.c.upper.is_(None))).label('missing'),
        ).select_from(active)).mappings().one())
        if filters.condition_status:
            query = query.where({'current': current, 'previous': and_(model.superseded_at.is_not(None), model.cancelled_at.is_(None)),
                                 'cancelled': model.cancelled_at.is_not(None)}[filters.condition_status])
        if filters.condition_judgment:
            within = and_(or_(model.lower.is_(None), model.value >= model.lower),
                          or_(model.upper.is_(None), model.value <= model.upper), ~missing)
            query = query.where({'outside': outside, 'missing': missing, 'within': within}[filters.condition_judgment])
    date = model.created_at if filters.sort == 'created_at' else DATES[model]
    page = _page(db, query, filters, (date.desc(), model.id.desc()), records=True)
    items = page['items']
    references = {}
    if model is WorkCondition and items:
        references = {row.id: row for row in db.scalars(select(WorkStandard).where(
            WorkStandard.id.in_({item.standard_id for item in items}),
        ))}
    if model is MaterialUsage and items:
        references = {receipt.id: (receipt, purchase) for receipt, purchase in db.execute(
            receipt_query().where(GoodsReceipt.id.in_({item.receipt_id for item in items})),
        )}
    reference_attr = 'standard_id' if model is WorkCondition else 'receipt_id'
    page['items'] = [payload(db, item, references.get(getattr(item, reference_attr, None))) for item in items]
    if model is ProcessResult:
        active = query.where(model.cancelled_at.is_(None)).subquery()
        page['summary'] = dict(db.execute(select(
            func.count().label('total'),
            func.count().filter(active.c.is_rework).label('rework'),
            func.count().filter(active.c.plan_id.is_(None)).label('unlinked'),
            func.coalesce(func.sum(active.c.hours), 0).label('hours'),
        ).select_from(active)).mappings().one())
        page['quantities'] = [dict(row) for row in db.execute(select(
            active.c.unit, func.sum(active.c.quantity).label('quantity'),
        ).group_by(active.c.unit).order_by(active.c.unit)).mappings()]
    return page | extras


def _receipts(db, filters):
    query = receipt_query().join(Project, Project.id == PurchaseOrder.project_id)
    synthetic = or_(GoodsReceipt.is_synthetic, PurchaseOrder.is_synthetic, Project.is_synthetic)
    conditions = _project_filters(db, PurchaseOrder.project_id, filters)
    if not filters.include_synthetic:
        conditions.append(~synthetic)
    if getattr(filters, 'lot', None):
        conditions.append(GoodsReceipt.lot == filters.lot)
    return query.where(*conditions), synthetic


def receipts(db, filters):
    query, synthetic = _receipts(db, filters)
    balance = GoodsReceipt.quantity - used_quantity(GoodsReceipt.id).correlate(GoodsReceipt).scalar_subquery()
    date = GoodsReceipt.created_at if filters.sort == 'created_at' else GoodsReceipt.received_on
    page = _page(db, query.where(*_dates(GoodsReceipt.received_on, filters, timestamp=False)).add_columns(
        balance, synthetic,
    ), filters, (date.desc(), GoodsReceipt.id.desc()))
    page['items'] = [ReceiptOut(
        id=receipt.id, project_id=order.project_id, lot=receipt.lot, unit=order.unit,
        quantity=receipt.quantity, remaining=remaining, received_on=receipt.received_on,
        material=order.material, receipt_reference=receipt.reference, purchase_reference=order.reference,
        is_synthetic=is_synthetic,
    ) for receipt, order, remaining, is_synthetic in page['items']]
    return page


def history(db, filters):
    event = OperationAudit
    before, after = event.details['before'], event.details['after']
    project = _project_filters(db, event.project_id, filters)
    synthetic = or_(
        Project.is_synthetic,
        func.coalesce(cast(before['is_synthetic'].astext, Boolean), False),
        func.coalesce(cast(after['is_synthetic'].astext, Boolean), False),
    )
    where = [event.action.like('process.%'), *project, *_dates(event.created_at, filters, timestamp=True)]
    if not filters.include_synthetic:
        where.append(~synthetic)
    for key in (*ASSIGNMENTS, 'lot'):
        value = getattr(filters, key)
        if value is not None:
            matches = or_(after[key].astext == value, before[key].astext == value)
            if key == 'lot':
                matches = or_(matches, after['result_lot'].astext == value, before['result_lot'].astext == value)
            where.append(matches)

    activity = select(
        func.concat('event:', event.id).label('id'), event.entity_id, event.project_id,
        event.created_at.label('occurred_at'), event.actor, event.action, event.id.label('sequence'),
        synthetic.label('is_synthetic'), before.label('before'), after.label('after'),
    ).join(Project, Project.id == event.project_id).where(*where)

    receipt_rows, receipt_synthetic = _receipts(db, filters)
    received_at = func.timezone('Asia/Seoul', cast(GoodsReceipt.received_on, DateTime))
    incoming = receipt_rows.with_only_columns(
        func.concat('receipt:', GoodsReceipt.id).label('id'), GoodsReceipt.id.label('entity_id'),
        PurchaseOrder.project_id, received_at.label('occurred_at'), GoodsReceipt.recorded_by.label('actor'),
        literal('receipt.created').label('action'), GoodsReceipt.id.label('sequence'),
        receipt_synthetic.label('is_synthetic'),
        literal(None, type_=JSONB).label('before'),
        func.jsonb_build_object(
            'lot', GoodsReceipt.lot, 'quantity', GoodsReceipt.quantity, 'unit', PurchaseOrder.unit,
            'purchase_reference', PurchaseOrder.reference, 'receipt_reference', GoodsReceipt.reference,
        ).label('after'),
    ).where(*_dates(GoodsReceipt.received_on, filters, timestamp=False))
    if any(getattr(filters, key) is not None for key in ASSIGNMENTS):
        incoming = incoming.where(false())
    timeline = union_all(activity, incoming).subquery()
    changed = or_(timeline.c.action.endswith('.updated'), timeline.c.action.endswith('.revised'))
    cancelled = timeline.c.action.endswith('.cancelled')
    summary = dict(db.execute(select(func.count().label('total'),
        func.count().filter(changed).label('changed'), func.count().filter(cancelled).label('cancelled'),
    ).select_from(timeline)).mappings().one())
    query = select(timeline)
    if filters.history_kind:
        prefix = 'receipt.' if filters.history_kind == 'receipt' else f'process.{filters.history_kind}.'
        query = query.where(timeline.c.action.startswith(prefix))
    if filters.history_change:
        query = query.where(changed if filters.history_change == 'changed' else cancelled)
    columns = (timeline.c.occurred_at, timeline.c.sequence, timeline.c.id)
    order = tuple(c.asc() if filters.history_order == 'oldest' else c.desc() for c in columns)
    page = _page(db, query, filters, order)
    page['summary'] = summary
    page['items'] = [dict(row._mapping) for row in page['items']]
    return page


def _sum_or_none(values):
    collected = [value for value in values if value is not None]
    return float(sum(collected)) if collected else None


def analysis(db, filters):
    now = datetime.now(SEOUL)
    cutoff = completion_cutoff(now, filters.end)

    def source(model, kind):
        query = _filtered_records(db, model, filters).join(Project, Project.id == model.project_id).where(
            model.cancelled_at.is_(None))
        if not filters.include_synthetic:
            query = query.where(~Project.is_synthetic)
        plan = model is WorkPlan
        if plan:
            query = query.where(WorkPlan.approved)
        else:
            query = query.where(ProcessResult.ended_at <= cutoff)
        event_time = func.timezone('Asia/Seoul', cast(WorkPlan.due_on, DateTime)) if plan else ProcessResult.started_at
        return query.with_only_columns(
            model.id, model.project_id, model.process_code, (model.is_synthetic | Project.is_synthetic).label('is_synthetic'),
            event_time.label('occurred_at'), literal(kind).label('kind'),
            (WorkPlan.planned_hours if plan else ProcessResult.hours).label('hours'),
            (false() if plan else ProcessResult.is_rework).label('rework'),
            (literal(None) if plan else func.extract('epoch', ProcessResult.ended_at - ProcessResult.started_at) / 3600
             ).label('duration'))

    records_cte = union_all(source(WorkPlan, 'work_plan'), source(ProcessResult, 'process_result')).cte('records')
    c = records_cte.c
    plan, result = c.kind == 'work_plan', c.kind == 'process_result'
    grouped = select(c.process_code, func.sum(c.hours).filter(plan).label('planned'),
                     func.sum(c.hours).filter(result).label('actual'), func.count().filter(result).label('n'),
                     func.count().filter(c.rework).label('rework'), func.sum(c.duration).label('duration')
                     ).group_by(c.process_code).subquery()
    order = (c.occurred_at.desc(), c.kind, c.id.desc())
    page = select(records_cte).order_by(*order).offset((filters.page - 1) * filters.page_size).limit(filters.page_size).subquery()
    snapshot = db.execute(select(func.count().label('total'), func.count().filter(c.is_synthetic).label('synthetic'),
        ordered_json_query(grouped, grouped.c.process_code).label('groups'),
        ordered_json_query(page, page.c.occurred_at.desc(), page.c.kind, page.c.id.desc()).label('items')
    ).select_from(records_cte)).one()
    groups = snapshot.groups or []
    planned = {g['process_code']: g['planned'] for g in groups if g['planned'] is not None}
    actual = {g['process_code']: (g['actual'], g['n'], g['rework'], g['duration']) for g in groups if g['n']}
    planned_total = _sum_or_none(planned.values())
    actual_total = _sum_or_none(row[0] for row in actual.values())
    records = sum(row[1] for row in actual.values())
    rework_count = sum(row[2] for row in actual.values())
    lead_time_total = sum(float(row[3]) for row in actual.values())
    metrics = [
        Metric(key='planned_hours', label='승인 계획 공수', value=planned_total, unit='h',
               formula='승인된 계획 공수 합계'),
        Metric(key='actual_hours', label='실적 공수', value=actual_total, unit='h', formula='기간 내 시작해 집계 기준 시각까지 끝난 작업의 기록 공수 합계'),
        Metric(key='rework_rate', label='재작업률', value=rework_count / records * 100 if records else None,
               unit='%', numerator=rework_count, denominator=records, formula='재작업 건수 ÷ 실적 건수 × 100'),
        Metric(key='lead_time_hours', label='평균 작업 리드타임',
               value=lead_time_total / records if records else None, unit='h',
               numerator=lead_time_total, denominator=records, formula='종료와 시작의 시간 차 합계 ÷ 실적 건수'),
    ]

    def points(index, divide=False):
        return [SeriesPoint(
            label=code,
            value=(float(actual[code][index]) / actual[code][1] * (100 if index == 2 else 1)
                   if divide else float(actual[code][index])) if code in actual else None,
        ) for code in codes]

    codes = sorted(planned.keys() | actual.keys())
    evidence = []
    for row in snapshot.items or []:
        is_result = row['kind'] == 'process_result'
        query_params = {
            'project_id': row['project_id'], 'record_id': row["id"],
            'tab': 'results' if is_result else 'plans',
        }
        if row['is_synthetic']:
            query_params['include_synthetic'] = 'true'
        label = '실적' if is_result else '승인 계획'
        evidence.append(Evidence(
            kind=row['kind'], id=row["id"], project_id=row['project_id'],
            label=f'{label} #{row["id"]} · {row["process_code"]}' + (' · 가상' if row['is_synthetic'] else ''),
            href=f'/process/results?{urlencode(query_params)}',
        ))
    return ProcessAnalysis(
        evidence_total=snapshot.total, synthetic_count=snapshot.synthetic,
        as_of=now, filters=filters, metrics=metrics, evidence=evidence,
        missing_counts={'planned_hours': sum(code not in planned for code in codes),
                        'actual_hours': sum(code not in actual for code in codes)},
        series={
            'planned_hours': [SeriesPoint(label=code, value=float(planned[code]) if code in planned else None)
                              for code in codes],
            'actual_hours': points(0), 'rework_rate': points(2, divide=True), 'lead_time_hours': points(3, divide=True),
        },
    )
