"""Administration, audit queries, and read-only notification preview."""

from datetime import UTC, datetime, timedelta

from sqlalchemy import func, or_, select

from app import config
from app.api.workspace.policy import actor, global_or_project_scope, project_scope, require_project
from app.db.models import (
    DocumentWorker, IngestionBatch, OperationAudit, Project, ProjectMember, SecurityAudit, User,
)
from app.db.workspace_models import NotificationRule
from app.services import auth, operations
from app.services.quotes import QuoteError
from app.services.workspace.process_queries import _dates, _page
from app.services.workspace.settings import setting_values

RULE_FIELDS = ('kind', 'threshold', 'project_id', 'recipient_role', 'channel', 'enabled')


def rules(db, filters):
    model = NotificationRule
    q = select(model).where(global_or_project_scope(db, model.project_id),
                            *_dates(model.updated_at, filters, timestamp=True))
    if filters.scope == 'global':
        q = q.where(model.project_id.is_(None))
    if filters.project_id is not None:
        require_project(db, filters.project_id)
        q = q.where(model.project_id == filters.project_id)
    if not filters.include_synthetic:
        q = q.where(~model.is_synthetic)
    for name in ('kind', 'enabled'):
        value = getattr(filters, name)
        if value is not None:
            q = q.where(getattr(model, name) == value)
    page = _page(db, q, filters, (model.updated_at.desc(), model.id.desc()), records=True)
    ids = [row.project_id for row in page['items'] if row.project_id is not None]
    labels = {p.id: f'{p.project_code} · {p.name}' for p in db.scalars(select(Project).where(Project.id.in_(ids)))}
    for row in page['items']:
        row.project_label = labels.get(row.project_id)
    return page


def save_rule(db, body, rule_id=None):
    project = operations.project(db, body.project_id) if body.project_id is not None else None
    before = None
    was_synthetic = False
    if rule_id is not None:
        row = db.scalar(select(NotificationRule).where(
            NotificationRule.id == rule_id, global_or_project_scope(db, NotificationRule.project_id),
        ).with_for_update().execution_options(populate_existing=True))
        if row is None:
            raise QuoteError('not_found', '알림 규칙을 찾을 수 없습니다.', 404)
        if body.version != row.version:
            raise QuoteError('version_conflict', '다른 사용자가 규칙을 변경했습니다. 다시 조회하세요.', 409)
        was_synthetic = row.is_synthetic
        before = {key: getattr(row, key) for key in RULE_FIELDS} | {'version': row.version}
    else:
        row = NotificationRule(version=0)
        db.add(row)
    for key in RULE_FIELDS:
        setattr(row, key, getattr(body, key))
    row.is_synthetic = bool(project and project.is_synthetic)
    row.version += 1
    row.updated_by, row.updated_at = actor(db), datetime.now(UTC)
    db.flush()
    auth.log(db, row.updated_by, 'notification.created' if before is None else 'notification.updated', row.id,
             details=dict(before=before, after={key: getattr(row, key) for key in RULE_FIELDS} | {'version': row.version},
                          is_synthetic=was_synthetic or row.is_synthetic))
    return row


def _observed_count(db, rule, now):
    from app.services.workspace.agent_recommendations import candidates

    rows = candidates(rule.kind, now, setting_values(db)['equipment_stale_minutes'], False).subquery()
    count = select(func.count()).select_from(rows).where(project_scope(db, rows.c.project_id))
    if rule.project_id is not None:
        count = count.where(rows.c.project_id == rule.project_id)
    return db.scalar(count)


def preview(db, body):
    if body.project_id is not None:
        operations.project(db, body.project_id)
    now = datetime.now(UTC)
    observed = _observed_count(db, body, now)
    users = select(User.id).where(User.active, User.role == body.recipient_role)
    if body.recipient_role != 'admin':
        eligible_project = select(ProjectMember.user_id).join(Project, Project.id == ProjectMember.project_id).where(
            ~Project.is_synthetic, project_scope(db, ProjectMember.project_id),
        )
        if body.project_id is not None:
            eligible_project = eligible_project.where(ProjectMember.project_id == body.project_id)
        users = users.where(User.id.in_(eligible_project))
    recipients = db.scalar(select(func.count()).select_from(users.subquery()))
    triggered = observed >= body.threshold
    if not body.enabled:
        status = 'disabled'
    elif body.channel == 'external_unconnected':
        status = 'unconnected'
    elif not triggered:
        status = 'below_threshold'
    else:
        status = 'eligible' if recipients else 'no_recipients'
    return dict(as_of=now, observed_count=observed, threshold_met=triggered, recipient_count=recipients, status=status)


def logs(db, filters):
    security = filters.kind == 'security'
    model = SecurityAudit if security else OperationAudit
    q = select(model).where(*_dates(model.created_at, filters, timestamp=True))
    if security:
        if not filters.include_synthetic:
            q = q.where(model.details['is_synthetic'].astext.is_distinct_from('true'))
    else:
        project_id = model.project_id
        synthetic = or_(Project.is_synthetic, *(
            flag.astext.is_not_distinct_from('true') for flag in (
                model.details['is_synthetic'], model.details['before']['is_synthetic'], model.details['after']['is_synthetic'],
            )
        ))
        q = q.join(Project, Project.id == project_id).where(project_scope(db, project_id)).add_columns(synthetic)
        if not filters.include_synthetic:
            q = q.where(~synthetic)
    if filters.project_id is not None:
        require_project(db, filters.project_id)
        if security:
            q = q.where(or_(
                model.details.contains({'after': {'project_id': filters.project_id}}),
                model.details.contains({'before': {'project_id': filters.project_id}}),
                model.details.contains({'after': {'project_ids': [filters.project_id]}}),
                model.details.contains({'before': {'project_ids': [filters.project_id]}}),
            ))
        else:
            q = q.where(project_id == filters.project_id)
    for key in ('actor', 'action'):
        value = getattr(filters, key)
        if value:
            q = q.where(getattr(model, key).icontains(value, autoescape=True))
    if filters.target:
        if security:
            q = q.where(model.target.icontains(filters.target, autoescape=True))
        else:
            from sqlalchemy import cast, String
            q = q.where(cast(model.entity_id, String).icontains(filters.target, autoescape=True))
    page = _page(db, q, filters, (model.created_at.desc(), model.id.desc()))
    entries = []
    for result in page['items']:
        row = result[0]
        details = row.details or {}
        entries.append(dict(
            id=row.id, at=row.created_at, actor=row.actor, action=row.action,
            target=row.target if security else str(row.entity_id),
            project_id=(details.get('after') or {}).get('project_id') if security else row.project_id,
            is_synthetic=bool(details.get('is_synthetic')) if security else result[1],
            details=row.details,
        ))
    page['items'] = entries
    return page


def connections(db):
    now = db.scalar(select(func.now()))
    heartbeat = db.scalar(select(func.max(DocumentWorker.heartbeat_at)))
    last_ingestion = db.scalar(select(func.max(IngestionBatch.created_at)).where(~IngestionBatch.is_synthetic))
    storage = {'local': '로컬 문서 저장소 설정', 's3': 'S3 문서 저장소 설정'}.get(
        config.DOCUMENT_STORAGE, '지원되는 문서 저장소 설정이 없습니다.')
    worker = '웹 프로세스 내 실행' if config.EMBEDDED_WORKER else '별도 프로세스 실행'
    return [
        dict(service='database', status='connected', last_seen=now, description='PostgreSQL 응답 확인'),
        dict(service='document_worker',
             status='active' if heartbeat and now - heartbeat < timedelta(minutes=3) else 'no_heartbeat',
             last_seen=heartbeat, description=worker),
        dict(service='document_ingestion',
             status='configured' if config.DOCUMENT_STORAGE in {'local', 's3'} else 'unconfigured',
             last_seen=last_ingestion, description=storage),
    ]
