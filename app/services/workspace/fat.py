"""프로젝트별 관측, 알람, 선택 가능한 설비 및 기록 시각."""

from datetime import UTC, datetime, timedelta

from sqlalchemy import case, func, literal, or_, select, union

from app.api.workspace.policy import actor, project_scope
from app.db.models import Project
from app.db.workspace_models import AlarmEvent, EquipmentObservation, MasterCode, ProcessResult, WorkPlan
from app.services.operations import audit, project
from app.services.quotes import QuoteError
from app.services.workspace.process_queries import _dates, _page, _project_filters
from app.services.workspace.settings import setting_values


def equipment_codes(db, p):
    # Shared equipment master data or an active assignment in this project.
    shared = select(MasterCode.code.label('code')).where(
        MasterCode.group == 'equipment', MasterCode.active, or_(p.is_synthetic, ~MasterCode.is_synthetic),
    )
    assignments = [
        select(m.equipment_code.label('code')).where(
            project_scope(db, m.project_id), m.project_id == p.id, m.cancelled_at.is_(None),
            m.equipment_code.is_not(None), or_(p.is_synthetic, ~m.is_synthetic),
        ) for m in (WorkPlan, ProcessResult)
    ]
    return union(shared, *assignments).subquery()


def references(db, filters, kind):
    if kind == 'projects':
        label = Project.project_code + ' · ' + Project.name + case((Project.is_synthetic, ' · 가상'), else_='')
        query = select(Project.id.label('id'), label.label('label')).where(project_scope(db, Project.id))
        if filters.choice_id:
            try:
                project_id = int(filters.choice_id)
            except ValueError:
                raise QuoteError('invalid_project', '프로젝트 ID를 확인하세요.', 422)
            query = query.where(Project.id == project_id)
        if not filters.include_synthetic:
            query = query.where(~Project.is_synthetic)
        if filters.search:
            query = query.where(label.icontains(filters.search, autoescape=True))
        order = (Project.project_code, Project.id)
    else:
        if filters.project_id is None:
            raise QuoteError('project_required', '프로젝트를 선택하세요.', 422)
        p = project(db, filters.project_id)
        codes = equipment_codes(db, p)
        query = select(codes.c.code.label('id'), codes.c.code.label('label'))
        if filters.choice_id:
            query = query.where(codes.c.code == filters.choice_id)
        if not filters.include_synthetic and p.is_synthetic:
            query = query.where(literal(False))
        if filters.search:
            query = query.where(codes.c.code.icontains(filters.search, autoescape=True))
        order = (codes.c.code,)
    page = _page(db, query, filters, order)
    page['items'] = [dict(r._mapping) for r in page['items']]
    return page


def valid_equipment(db, p, requested):
    codes = equipment_codes(db, p)
    return set(db.scalars(select(codes.c.code).where(codes.c.code.in_(requested))))


def serialize(row, *, stale_minutes=None, now=None):
    data = {c.key: getattr(row, c.key) for c in row.__table__.columns if c.key != 'created_at'}
    if isinstance(row, EquipmentObservation):
        data['stale_minutes'] = stale_minutes
        data['stale'] = now - row.observed_at > timedelta(minutes=stale_minutes)
    else:
        data['duration_seconds'] = (row.cleared_at - row.occurred_at).total_seconds() if row.cleared_at else None
    return data


def event_list(db, filters, model):
    stamp = model.observed_at if model is EquipmentObservation else model.occurred_at
    query = select(model).where(*_project_filters(db, model.project_id, filters),
                                *_dates(stamp, filters, timestamp=True))
    if not filters.include_synthetic:
        query = query.where(~model.is_synthetic)
    for name in ('equipment_code', 'process_code', 'severity', 'code'):
        value = getattr(filters, name)
        if value is not None and hasattr(model, name):
            query = query.where(getattr(model, name) == value)
    if filters.record_id is not None:
        query = query.where(model.id == filters.record_id)
    if filters.latest_only and model is EquipmentObservation:
        ranked = query.with_only_columns(model.id, func.row_number().over(
            partition_by=(model.project_id, model.equipment_code), order_by=(stamp.desc(), model.id.desc()),
        ).label('position')).subquery()
        query = select(model).where(model.id.in_(select(ranked.c.id).where(ranked.c.position == 1)))
    if model is AlarmEvent and filters.clearance:
        query = query.where(model.cleared_at.is_(None) if filters.clearance == 'missing' else model.cleared_at.is_not(None))
    extras = {}
    stale_minutes = setting_values(db)['equipment_stale_minutes'] if model is EquipmentObservation else None
    now = datetime.now(UTC)
    if model is EquipmentObservation:
        cutoff = now - timedelta(minutes=stale_minutes)
        observed = query.subquery()
        extras['summary'] = dict(db.execute(select(
            func.count().label('total'),
            func.count().filter(observed.c.state == 'stopped').label('stopped'),
            func.count().filter(observed.c.observed_at < cutoff).label('stale'),
        ).select_from(observed)).mappings().one())
        pairs = select(observed.c.project_id, observed.c.equipment_code).distinct().subquery()
        extras['summary']['equipment'] = db.scalar(select(func.count()).select_from(pairs))
        extras['as_of'] = now
        if filters.observation_state:
            query = query.where(model.state == filters.observation_state)
        if filters.freshness:
            query = query.where(model.observed_at < cutoff if filters.freshness == 'stale' else model.observed_at >= cutoff)
    if model is AlarmEvent:
        rows = query.subquery()
        summary = db.execute(select(func.count().label('total'),
            func.count().filter(rows.c.severity == 'critical').label('critical'),
            func.count().filter(rows.c.cleared_at.is_(None)).label('missing_clearance')).select_from(rows)).mappings().one()
        extras['summary'] = dict(summary)
        for key, column in (('by_code', rows.c.code), ('by_equipment', rows.c.equipment_code)):
            ranking = select(column.label('label'), func.count().label('count')).select_from(rows).group_by(column).order_by(func.count().desc(), column)
            extras[key] = [dict(row) for row in db.execute(ranking).mappings()]
    page = _page(db, query, filters, (stamp.desc(), model.id.desc()), records=True)
    page['items'] = [serialize(row, stale_minutes=stale_minutes, now=now) for row in page['items']]
    if stale_minutes is not None:
        page['stale_minutes'] = stale_minutes
    return page | extras


def add_event(db, body, model):
    # Serializing per project gives manual writes and file imports the same duplicate check.
    p = project(db, body.project_id, lock=True)
    if body.equipment_code not in valid_equipment(db, p, [body.equipment_code]):
        raise QuoteError('invalid_equipment', '이 프로젝트에서 참조할 수 없는 설비 코드입니다.', 403)
    if model is AlarmEvent and db.scalar(select(model.id).where(
        model.project_id == p.id, model.source == body.source, model.event_key == body.event_key,
    )):
        raise QuoteError('duplicate_alarm', '같은 출처와 이벤트 키가 이미 있습니다.', 409)
    row = model(**body.model_dump(), is_synthetic=p.is_synthetic, recorded_by=actor(db))
    db.add(row)
    db.flush()
    audit(db, p.id, row.recorded_by, f'{model.__tablename__}.created', row.id, {'equipment_code': row.equipment_code})
    stale_minutes = setting_values(db)['equipment_stale_minutes'] if model is EquipmentObservation else None
    return serialize(row, stale_minutes=stale_minutes, now=datetime.now(UTC))
