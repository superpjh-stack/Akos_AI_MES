"""Server formula catalog and effective-dated KPI targets."""

from datetime import UTC, date, datetime, timedelta

from fastapi.encoders import jsonable_encoder
from sqlalchemy import func, or_, select, text
from sqlalchemy.orm import aliased

from app.api.workspace.policy import actor, global_or_project_scope, require_project
from app.db.models import Project
from app.db.workspace_models import KpiDefinition, KpiTarget
from app.services import auth
from app.services.quotes import QuoteError


# Quantity definitions select one recorded unit. Additive goals are daily totals.
FORMULAS = {
    'production_quantity': ('생산량 · 일 합계', None, 'productivity'),
    'actual_hours': ('실적 공수 · 일 합계', 'h', 'productivity'),
    'lead_time_hours': ('평균 작업 리드타임', 'h', 'productivity'),
    'uptime_rate': ('관측 구간 설비가동률', '%', 'productivity'),
    'first_pass_rate': ('FAT 초회 합격률', '%', 'quality'),
    'final_pass_rate': ('FAT 최종 합격률', '%', 'quality'),
    'final_failure_rate': ('FAT 최종 불합격률', '%', 'quality'),
    'shipping_pass_rate': ('출하 검사 합격률', '%', 'quality'),
    'customer_claims': ('프로젝트당 고객 과거 클레임 평균', '건/프로젝트', 'quality'),
}


def payload(row):
    return {c.name: getattr(row, c.name) for c in row.__table__.columns}


def conflict(message):
    raise QuoteError('kpi_conflict', message, 409)


def lock(db):
    # Serializes overlapping inserts as well as revisions, including empty scopes.
    db.execute(text('SELECT pg_advisory_xact_lock(7260120507)'))


def get_record(db, model, record_id):
    row = db.get(model, record_id, populate_existing=True)
    if row is None:
        raise QuoteError('not_found', '요청한 기록을 찾을 수 없습니다.', 404)
    return row


def definitions(db):
    return dict(
        items=[payload(r) for r in db.scalars(select(KpiDefinition).order_by(KpiDefinition.key))],
        formulas=[dict(key=k, label=v[0], unit=v[1], domain=v[2]) for k, v in FORMULAS.items()],
    )


def save_definition(db, body, record_id=None):
    lock(db)
    formula = FORMULAS.get(body.formula_key)
    if not formula or (formula[1] is not None and body.unit != formula[1]):
        raise QuoteError('invalid_formula', '등록 산식과 허용 단위를 확인하세요.', 422)
    row = get_record(db, KpiDefinition, record_id) if record_id else KpiDefinition()
    before = payload(row) if record_id else None
    if record_id:
        if row.version != body.version:
            conflict('지표가 변경되었습니다. 최신 버전을 확인하세요.')
        used = db.scalar(select(KpiTarget.id).where(KpiTarget.definition_id == row.id).limit(1))
        if used and any(
            getattr(body, k) != getattr(row, k) for k in ('key', 'formula_key', 'unit', 'direction')
        ):
            conflict('목표 이력이 있는 지표의 코드·산식·단위·방향은 고정됩니다. 새 지표를 등록하세요.')
    duplicate = select(KpiDefinition.id).where(
        KpiDefinition.key == body.key, KpiDefinition.id != (record_id or 0)
    )
    if db.scalar(duplicate):
        conflict('이미 등록된 지표 코드입니다.')
    for k, v in body.model_dump(exclude={'version'}).items():
        setattr(row, k, v)
    row.version = row.version + 1 if record_id else 1
    row.updated_at, row.updated_by = datetime.now(UTC), actor(db)
    db.add(row)
    db.flush()
    auth.log(
        db,
        row.updated_by,
        'kpi.definition_saved',
        row.id,
        details=jsonable_encoder(dict(before=before, after=payload(row))),
    )
    return payload(row)


def targets(db, filters):
    t = KpiTarget
    query = select(t).where(global_or_project_scope(db, t.project_id))
    if filters.project_id is not None:
        require_project(db, filters.project_id)
        query = query.where(or_(t.project_id.is_(None), t.project_id == filters.project_id))
    if filters.process_code:
        query = query.where(or_(t.process_code.is_(None), t.process_code == filters.process_code))
    if filters.definition_id:
        query = query.where(t.definition_id == filters.definition_id)
    if filters.start:
        query = query.where(or_(t.valid_to.is_(None), t.valid_to >= filters.start))
    if filters.end:
        query = query.where(t.valid_from <= filters.end)
    if not filters.include_synthetic:
        query = query.where(~t.is_synthetic)
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    successor = aliased(t)
    revised = select(successor.id).where(successor.previous_id == t.id).exists()
    rows = db.execute(
        query.add_columns(revised)
        .order_by(t.valid_from.desc(), t.id.desc())
        .offset((filters.page - 1) * filters.page_size)
        .limit(filters.page_size)
    )
    return dict(
        items=[payload(r) | dict(revised=has_next) for r, has_next in rows],
        total=total,
        page=filters.page,
        page_size=filters.page_size,
    )


def latest_target(db, record_id):
    t = KpiTarget
    scope = global_or_project_scope(db, t.project_id)
    chain = select(t.id).where(t.id == record_id, scope).cte('revision_chain', recursive=True)
    chain = chain.union_all(select(t.id).join(chain, t.previous_id == chain.c.id).where(scope))
    row = db.scalar(select(t).join(chain, chain.c.id == t.id).order_by(t.revision.desc()).limit(1))
    if row is None:
        raise QuoteError('not_found', '요청한 목표를 찾을 수 없습니다.', 404)
    return payload(row)


def save_target(db, body, record_id=None):
    lock(db)
    old = get_record(db, KpiTarget, record_id) if record_id else None
    before = payload(old) if old else None
    if old:
        if body.revision != old.revision or db.scalar(
            select(KpiTarget.id).where(KpiTarget.previous_id == old.id)
        ):
            conflict('개정된 목표입니다. 최신 이력을 확인하세요.')
        if body.valid_from <= old.valid_from:
            conflict('개정 시작일은 기존 목표 시작일 이후여야 합니다.')
    scope = {k: getattr(old or body, k) for k in ('definition_id', 'project_id', 'process_code')}
    definition = get_record(db, KpiDefinition, scope['definition_id'])
    if not definition.active:
        conflict('비활성 지표에는 목표를 등록할 수 없습니다.')
    if scope['process_code'] and FORMULAS[definition.formula_key][2] != 'productivity':
        raise QuoteError('invalid_scope', '이 품질 산식은 공정별 실적을 제공하지 않습니다.', 422)
    if FORMULAS[definition.formula_key][1] == '%' and body.target > 100:
        raise QuoteError('invalid_target', '백분율 목표는 0~100 범위입니다.', 422)
    pid = scope['project_id']
    if pid is not None:
        require_project(db, pid)
    synthetic = bool(pid and get_record(db, Project, pid).is_synthetic)
    t = KpiTarget
    overlap = (
        select(t.id)
        .filter_by(**scope)
        .where(
            t.id != (record_id or 0),
            t.valid_from <= (body.valid_to or date.max),
            or_(t.valid_to.is_(None), t.valid_to >= body.valid_from),
        )
    )
    if db.scalar(overlap.limit(1)):
        conflict('같은 지표·프로젝트·공정의 적용기간이 겹칩니다.')
    if old:
        old.valid_to = min(old.valid_to or date.max, body.valid_from - timedelta(days=1))
    row = t(
        **scope,
        target=body.target,
        owner=body.owner,
        valid_from=body.valid_from,
        valid_to=body.valid_to,
        updated_by=actor(db),
        is_synthetic=synthetic,
        revision=old.revision + 1 if old else 1,
        previous_id=record_id,
    )
    db.add(row)
    db.flush()
    auth.log(
        db,
        row.updated_by,
        'kpi.target_saved',
        row.id,
        details=jsonable_encoder(
            dict(before=before, after=payload(row), project_id=pid, is_synthetic=synthetic)
        ),
    )
    return payload(row)
