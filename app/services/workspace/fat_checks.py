"""사전점검의 원 시험결과와 승인된 품질 개정을 보존한다."""

from datetime import UTC, datetime

from sqlalchemy import and_, func, or_, select

from app.api.workspace.policy import actor, project_scope, require_project
from app.db.models import FatResult, ProjectItem
from app.db.workspace_models import FatPrecheck, QualityStandard
from app.services.operations import audit, project, today
from app.services.quotes import QuoteError
from app.services.workspace.master import lock_quality_code, quality_standard_on
from app.services.workspace.process_queries import _dates, _page, _project_filters


def candidates_query(db, include_synthetic):
    f, q = FatResult, QualityStandard
    stmt = select(f, q).join(q, and_(
        q.code == f.item_code, or_(q.product_code.is_(None), q.product_code == f.product_code),
    )).where(f.result == 'FAIL', project_scope(db, f.project_id),
             quality_standard_on(today(), include_synthetic=and_(f.is_synthetic, include_synthetic)))
    if not include_synthetic:
        stmt = stmt.where(~f.is_synthetic)
    return stmt


def evidence(f, q):
    return dict(project_id=f.project_id, item=f.item_code, source_fat_id=f.id, issue=f.issue, tested_on=f.tested_on,
                standard_revision_id=q.id, standard_code=q.code, standard_name=q.name, revision=q.revision,
                judgment_type=q.judgment_type, lower=q.lower, upper=q.upper, unit=q.unit, product_code=q.product_code,
                is_synthetic=f.is_synthetic or q.is_synthetic)


def _checked(row, f, q):
    return evidence(f, q) | {c.key: getattr(row, c.key) for c in row.__table__.columns if c.key != 'created_at'}


def list_checks(db, filters, *, candidates):
    f, q, c = FatResult, QualityStandard, FatPrecheck
    if candidates:
        query = candidates_query(db, filters.include_synthetic)
        already = select(c.id).where(c.source_fat_id == f.id, c.standard_revision_id == q.id)
        query = query.where(~already.exists())
        model, stamp = f, f.tested_on
    else:
        query = select(c, f, q).join(f, f.id == c.source_fat_id).join(q, q.id == c.standard_revision_id)
        model, stamp = c, c.created_at
    query = query.where(*_project_filters(db, model.project_id, filters), *_dates(stamp, filters, timestamp=not candidates))
    if filters.item:
        query = query.where(f.item_code == filters.item)
    if filters.source_fat_id:
        query = query.where(f.id == filters.source_fat_id)
    if filters.equipment_type:
        query = query.where(model.project_id.in_(select(ProjectItem.project_id).where(
            ProjectItem.equipment_type == filters.equipment_type, project_scope(db, ProjectItem.project_id))))
    if not filters.include_synthetic:
        query = query.where(~model.is_synthetic, ~f.is_synthetic, ~q.is_synthetic)
    extras = {}
    order = (stamp.desc(), model.id.desc(), q.id)
    if not candidates:
        if filters.assignee:
            query = query.where(c.assignee.icontains(filters.assignee, autoescape=True))
        statuses = query.with_only_columns(c.status).subquery()
        extras['summary'] = dict(db.execute(select(
            func.count().filter(statuses.c.status == 'open').label('open'),
            func.count().filter(statuses.c.status == 'done').label('done'),
        ).select_from(statuses)).mappings().one())
        if filters.check_status:
            query = query.where(c.status == filters.check_status)
        order = ((c.status == 'open').desc(), *order)
    page = _page(db, query, filters, order)
    page['items'] = [(evidence if candidates else _checked)(*entry) for entry in page['items']]
    return page | extras


def save(db, body):
    p = project(db, body.project_id, lock=True)
    f = db.scalar(select(FatResult).where(FatResult.id == body.source_fat_id, FatResult.project_id == p.id))
    if f is None:
        raise QuoteError('inaccessible_fat', '선택한 프로젝트에서 이 시험결과를 참조할 수 없습니다.', 403)
    lock_quality_code(db, f.item_code)
    pair = db.execute(candidates_query(db, p.is_synthetic).where(
        FatResult.id == f.id, QualityStandard.id == body.standard_revision_id, FatResult.item_code == body.item,
    )).one_or_none()
    if pair is None:
        raise QuoteError('invalid_check_evidence', '실패 시험과 현재 적용 가능한 품질기준을 다시 선택하세요.', 422)
    existing = db.scalar(select(FatPrecheck.id).where(FatPrecheck.source_fat_id == f.id,
                                                       FatPrecheck.standard_revision_id == body.standard_revision_id))
    if existing:
        raise QuoteError('duplicate_precheck', '이미 등록한 점검 항목입니다.', 409)
    row = FatPrecheck(**body.model_dump(), recorded_by=actor(db), is_synthetic=p.is_synthetic)
    db.add(row)
    db.flush()
    audit(db, p.id, row.recorded_by, 'fat.precheck.created', row.id, {'source_fat_id': f.id,
          'standard_revision_id': row.standard_revision_id})
    return _checked(row, *pair)


def update(db, row_id, body):
    row = db.scalar(select(FatPrecheck).where(FatPrecheck.id == row_id).with_for_update()
                    .execution_options(populate_existing=True))
    if row is None:
        raise QuoteError('not_found', '점검 항목을 찾을 수 없습니다.', 404)
    require_project(db, row.project_id)
    if row.version != body.version:
        raise QuoteError('version_conflict', '다른 사용자가 수정했습니다. 다시 조회하세요.', 409)
    if body.status != row.status:
        row.checked_at = datetime.now(UTC) if body.status == 'done' else None
    row.assignee, row.status, row.note = body.assignee, body.status, body.note
    row.version += 1
    audit(db, row.project_id, actor(db), 'fat.precheck.updated', row.id,
          {'status': row.status, 'assignee': row.assignee, 'note': row.note,
           'checked_at': row.checked_at.isoformat() if row.checked_at else None})
    return _checked(row, db.get(FatResult, row.source_fat_id), db.get(QualityStandard, row.standard_revision_id))
