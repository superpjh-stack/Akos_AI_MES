"""Materialize rule occurrences on inbox reads and preserve their processing history."""
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, func, literal, or_, select
from sqlalchemy.dialects.postgresql import insert

from app.api.workspace.policy import READ_ROLES, actor, project_scope, require_project
from app.db.models import FatResult, GoodsReceipt, Project, ProjectMember, PurchaseOrder, User
from app.db.workspace_models import EquipmentObservation, NotificationRule, Recommendation
from app.services import operations
from app.services.quotes import QuoteError
from app.services.workspace import agent_evidence as ev
from app.services.workspace.agents import list_records
from app.services.workspace.master import SEOUL
from app.services.workspace.settings import setting_values

KINDS = {'purchase_delays': ('purchase_order', 'warning', '미입고 잔량과 공급사의 납기 일정을 확인하세요.'),
         'fat_failures': ('fat_result', 'critical', '최종 실패 시험과 재시험 조치를 검토하세요.'),
         'equipment_stale': ('equipment_observation', 'warning', '현장의 설비 상태를 다시 확인하세요.')}


def candidates(kind, now, stale_minutes, synthetic):
    """Whole rule population. Only scoped existence/count checks or scoped inserts may consume these IDs."""
    p = Project.__table__.c
    day = now.astimezone(SEOUL).date()
    table = {'purchase_delays': PurchaseOrder, 'equipment_stale': EquipmentObservation,
             'fat_failures': FatResult}[kind].__table__
    m = table.c
    is_synthetic = m.is_synthetic | p.is_synthetic
    q = select(m.id, m.project_id, is_synthetic.label('is_synthetic')).select_from(
        table.join(Project.__table__, m.project_id == p.id))
    if not synthetic:
        q = q.where(~is_synthetic)
    if kind == 'purchase_delays':
        receipt = GoodsReceipt.__table__.c
        stock = select(func.coalesce(func.sum(receipt.quantity), 0)).where(
            receipt.purchase_id == m.id, receipt.received_on <= day)
        if not synthetic:
            stock = stock.where(~receipt.is_synthetic)
        q = q.where(m.status != 'cancelled', m.needed_on < day, m.ordered_on <= day,
                    m.quantity > stock.scalar_subquery())
    elif kind == 'fat_failures':
        next_trial = table.alias().c
        newer = select(next_trial.id).where(next_trial.previous_id == m.id, next_trial.project_id == m.project_id,
                                            next_trial.tested_on <= day)
        if not synthetic:
            newer = newer.where(~next_trial.is_synthetic)
        q = q.where(m.result == 'FAIL', m.tested_on <= day, ~newer.exists())
    else:
        latest = q.add_columns(m.observed_at, func.row_number().over(
            partition_by=(m.project_id, m.equipment_code), order_by=(m.observed_at.desc(), m.id.desc()),
        ).label('position')).where(m.observed_at <= now).subquery()
        q = select(latest.c.id, latest.c.project_id, latest.c.is_synthetic).where(
            latest.c.position == 1, latest.c.observed_at < now - timedelta(minutes=stale_minutes))
    return q


def materialize(db, kind, now, settings, synthetic):
    principal = db.info['principal']
    if not principal.active or principal.role not in READ_ROLES[ev.SOURCES[KINDS[kind][0]][1]]:
        return
    rule = NotificationRule.__table__.c
    source = candidates(kind, now, settings['equipment_stale_minutes'], synthetic).cte('source')
    population = select(rule.id.label('rule_id'), rule.threshold, source, func.count().over(
        partition_by=rule.id).label('observed')).join_from(NotificationRule.__table__, source, or_(
            rule.project_id.is_(None), rule.project_id == source.c.project_id)).where(
        rule.enabled, rule.channel == 'in_app', rule.kind == kind, rule.recipient_role == principal.role)
    if not synthetic:
        population = population.where(~rule.is_synthetic)
    hit = population.cte('hit').c
    key = func.concat(hit.rule_id, ':', principal.role, ':', kind, ':', hit.project_id, ':', hit.id)
    matches = select(hit.project_id, hit.rule_id, literal(kind), literal(principal.role), literal(KINDS[kind][0]),
                     hit.id, key, hit.threshold, hit.is_synthetic, literal('알림 규칙'), literal('open'), literal(1)
                     ).where(hit.observed >= hit.threshold, project_scope(db, hit.project_id),
                             hit.is_synthetic == synthetic).order_by(hit.rule_id, hit.project_id, hit.id)
    columns = ['project_id', 'rule_id', 'kind', 'recipient_role', 'entity_kind', 'entity_id', 'occurrence_key',
               'threshold', 'is_synthetic', 'recorded_by', 'status', 'version']
    stmt = insert(Recommendation.__table__).from_select(columns, matches).on_conflict_do_nothing(
        index_elements=['occurrence_key'])
    db.execute(stmt)


def eligible_assignees(project_id, role):
    q = select(User).where(User.active, User.role == role)
    if role != 'admin':
        q = q.where(User.id.in_(select(ProjectMember.user_id).where(ProjectMember.project_id == project_id)))
    return q


def readable(db, settings, now, synthetic):
    r, rule = Recommendation, NotificationRule
    principal = db.info['principal']
    sources = []
    for kind, (source_kind, _, _) in KINDS.items():
        model, area, *_ = ev.SOURCES[source_kind]
        if principal.role not in READ_ROLES[area]:
            continue
        source = select(model.id).where(model.id == r.entity_id, model.project_id == r.project_id)
        if not synthetic:
            source = source.where(~model.is_synthetic)
        sources.append(and_(r.kind == kind, source.correlate(r).exists()))
    return ev.scoped(db, r, synthetic).join(rule, rule.id == r.rule_id).where(
        or_(*sources), rule.channel == 'in_app', rule.enabled,
        rule.recipient_role == principal.role, r.recipient_role == principal.role,
        rule.kind == r.kind, or_(rule.project_id.is_(None), rule.project_id == r.project_id),
        r.created_at >= now - timedelta(days=settings['notification_retention_days']))


def display(db, row):
    assignee = None
    if row.assignee:
        assignee = db.scalar(eligible_assignees(row.project_id, row.recipient_role).where(User.id == row.assignee))
    return {key: getattr(row, key) for key in (
        'id', 'project_id', 'rule_id', 'kind', 'entity_kind', 'entity_id', 'threshold', 'is_synthetic',
        'status', 'version', 'created_at')} | dict(
        severity=KINDS[row.kind][1], action=KINDS[row.kind][2], assignee=assignee.id if assignee else None,
        assignee_name=assignee.display_name if assignee else None,
        evidence=ev.source_link(row.entity_kind, row.entity_id, row.project_id, row.is_synthetic))


def recommendations(db, filters):
    if filters.project_id is not None:
        require_project(db, filters.project_id)
    settings, now = setting_values(db), datetime.now(UTC)
    q = readable(db, settings, now, filters.include_synthetic)
    for kind, (_, severity, _) in KINDS.items():
        if filters.kind and kind != filters.kind or filters.severity and severity != filters.severity:
            continue
        materialize(db, kind, now, settings, False)
        if filters.include_synthetic:
            materialize(db, kind, now, settings, True)
    for key in ('kind', 'status'):
        if (value := getattr(filters, key)) is not None:
            q = q.where(getattr(Recommendation, key) == value)
    if filters.severity:
        q = q.where(Recommendation.kind.in_([k for k, v in KINDS.items() if v[1] == filters.severity]))
    return list_records(db, Recommendation, q, filters, lambda r: display(db, r)) | {
        'retention_days': settings['notification_retention_days'], 'as_of': now}


def one(db, record_id, synthetic, lock=False):
    q = readable(db, setting_values(db), datetime.now(UTC), synthetic).where(Recommendation.id == record_id)
    if lock:
        q = q.with_for_update(of=(Recommendation, NotificationRule)).execution_options(populate_existing=True)
    row = db.scalar(q)
    if row is None:
        raise ev.missing()
    return row


def assignees(db, record_id, filters):
    row = one(db, record_id, filters.include_synthetic)
    from app.services.workspace.process_queries import _page
    q = eligible_assignees(row.project_id, row.recipient_role)
    if filters.choice_id:
        q = q.where(User.id == filters.choice_id)
    if filters.search:
        q = q.where(User.display_name.icontains(filters.search, autoescape=True) |
                    User.username.icontains(filters.search, autoescape=True))
    page = _page(db, q, filters, (User.display_name, User.id), records=True)
    return page | {'items': [dict(id=u.id, label=f'{u.display_name} ({u.username})') for u in page['items']]}


def handle(db, record_id, body, synthetic):
    row = one(db, record_id, synthetic, lock=True)
    if row.version != body.version:
        raise QuoteError('version_conflict', '처리 기록이 변경되었습니다. 다시 조회하세요.', 409)
    if body.assignee is not None:
        user = db.scalar(eligible_assignees(row.project_id, row.recipient_role).where(User.id == body.assignee))
        if user is None:
            raise QuoteError('invalid_assignee', '프로젝트와 수신 역할이 일치하는 담당자를 선택하세요.', 422)
    before = dict(status=row.status, assignee=row.assignee)
    row.status, row.assignee, row.version = body.status, body.assignee, row.version + 1
    operations.audit(db, row.project_id, actor(db), 'agent.recommendation_handled', row.id, dict(
        before=before, after=dict(status=row.status, assignee=row.assignee), version=row.version))
    return display(db, row)
