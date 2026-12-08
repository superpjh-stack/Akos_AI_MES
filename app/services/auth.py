"""계정, 해시 세션, 역할·프로젝트 범위. 브라우저 쿠키를 인증 수단으로 사용하지 않는다."""
import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from threading import Lock
from time import monotonic

from sqlalchemy import delete, event, select
from sqlalchemy.orm import Session, with_loader_criteria

from app.db import workspace_models
from app.db.models import (
    AuthSession, BomLine, Budget, DocumentBlob, DocumentElement, DocumentReview, DocumentRun,
    DocumentVersion, FatResult, GoodsReceipt, IngestionBatch, IngestionItem, OperationAudit,
    Prediction, Project, ProjectDocument, ProjectItem, ProjectMember, PurchaseOrder, Quote,
    QuoteLine, SecurityAudit, Settlement, User,
)
from app.services.quotes import QuoteError

ROLES = {'admin': '관리자', 'manager': '프로젝트 관리자', 'estimator': '견적 담당',
         'buyer': '구매 담당', 'quality': '품질 담당', 'viewer': '조회 담당'}
QUOTE_READ_ROLES = frozenset({'admin', 'manager', 'estimator'})
_failures = {}
_lock = Lock()


def utcnow():
    return datetime.now(timezone.utc)


def password_hash(password, salt=None):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac('sha256', password.encode(), bytes.fromhex(salt), 600_000).hex()
    return f'pbkdf2_sha256$600000${salt}${digest}'


def verify_password(password, stored):
    try:
        algo, iterations, salt, digest = stored.split('$')
        if algo != 'pbkdf2_sha256' or iterations != '600000':
            return False
        return hmac.compare_digest(password_hash(password, salt), stored)
    except (ValueError, TypeError):
        return False


DUMMY_HASH = password_hash('unused-login-timing-value')


def token_hash(raw):
    return hashlib.sha256(raw.encode()).hexdigest()


def log(db, actor, action, target='', *, details=None):
    db.add(SecurityAudit(actor=actor, action=action, target=str(target), details=details))
    db.flush()


def user_payload(db, u):
    return {'id': u.id, 'username': u.username, 'display_name': u.display_name, 'role': u.role,
            'role_label': ROLES[u.role], 'active': u.active,
            'project_ids': list(db.scalars(select(ProjectMember.project_id).where(ProjectMember.user_id == u.id)))}


def create_session(db, user):
    raw = secrets.token_urlsafe(32)
    expires = utcnow() + timedelta(hours=8)
    db.add(AuthSession(token_hash=token_hash(raw), user_id=user.id, expires_at=expires))
    db.flush()
    return {'token': raw, 'expires_at': expires.isoformat(), 'user': user_payload(db, user)}


def login(db, username, password):
    # 단일 프로세스 로컬 실행 제한. 운영 다중 worker에서는 공유 저장소로 전환한다.
    now = monotonic()
    with _lock:
        recent = [t for t in _failures.get(username, []) if now-t < 300]
        _failures[username] = recent
        limited = len(recent) >= 5
    if limited:
        return None, 429
    u = db.scalar(select(User).where(User.username == username))
    valid = verify_password(password, u.password_hash if u else DUMMY_HASH)
    if not u or not valid or not u.active:
        with _lock:
            if len(_failures) > 10000:
                _failures.clear()
            _failures.setdefault(username, []).append(now)
        log(db, username, 'login.failed')
        return None, 401
    with _lock:
        _failures.pop(username, None)
    log(db, username, 'login.success')
    return create_session(db, u), 200


def authenticated(db, raw):
    row = db.scalar(select(AuthSession).where(AuthSession.token_hash == token_hash(raw), AuthSession.expires_at > utcnow()))
    u = db.get(User, row.user_id) if row else None
    if u is None or not u.active:
        raise QuoteError('authentication_required', '로그인이 필요하거나 세션이 만료되었습니다.', 401)
    return u


def scope(db, user):
    db.info['principal'] = user
    db.info['allowed_projects'] = None if user.role == 'admin' else list(db.scalars(
        select(ProjectMember.project_id).where(ProjectMember.user_id == user.id)))


def can_read_quotes(db: Session) -> bool:
    user = db.info.get('principal')
    return user is not None and user.role in QUOTE_READ_ROLES


def can_write(user, area):
    if user.role == 'admin':
        return True
    return user.role in {'projects': {'manager'}, 'quotes': {'manager', 'estimator'},
                        'purchase': {'manager', 'buyer'}, 'fat': {'manager', 'quality'},
                        'approve': {'manager'}}.get(area, set())


def actor(db, fallback):
    u = db.info.get('principal')
    return f'{u.display_name} ({u.username})' if u else fallback


def require_project(db, project_id):
    allowed = db.info.get('allowed_projects')
    if allowed is not None and project_id not in allowed:
        raise QuoteError('project_forbidden', '접근 권한이 없는 프로젝트입니다.', 403)


@event.listens_for(Session, 'do_orm_execute')
def scoped_reads(state):
    """목록·통계·관계 로딩에도 같은 프로젝트 범위를 적용한다."""
    ids = state.session.info.get('allowed_projects')
    if ids is None or not state.is_select:
        return
    options = [with_loader_criteria(Project, Project.id.in_(ids), include_aliases=True)]
    for model in (
        Quote, ProjectItem, BomLine, Budget, Settlement, PurchaseOrder, FatResult, OperationAudit,
        ProjectDocument, DocumentVersion, DocumentRun, DocumentElement, DocumentReview,
        DocumentBlob, IngestionBatch, IngestionItem, *workspace_models.PROJECT_SCOPED_MODELS,
    ):
        options.append(with_loader_criteria(model, model.project_id.in_(ids), include_aliases=True))
    for model in workspace_models.GLOBAL_OR_PROJECT_SCOPED_MODELS:
        criterion = model.project_id.is_(None) | model.project_id.in_(ids)
        options.append(with_loader_criteria(model, criterion, include_aliases=True))
    quote_ids = select(Quote.id).where(Quote.project_id.in_(ids))
    for model in (Prediction, QuoteLine):
        options.append(with_loader_criteria(model, model.quote_id.in_(quote_ids), include_aliases=True))
    purchase_ids = select(PurchaseOrder.id).where(PurchaseOrder.project_id.in_(ids))
    options.append(with_loader_criteria(GoodsReceipt, GoodsReceipt.purchase_id.in_(purchase_ids), include_aliases=True))
    state.statement = state.statement.options(*options)


@event.listens_for(Session, 'before_flush')
def grant_created_projects(db, flush_context, instances):
    u = db.info.get('principal')
    if not u or u.role == 'admin':
        return
    for obj in list(db.new):
        if isinstance(obj, Project):
            db.add(ProjectMember(user_id=u.id, project=obj))


@event.listens_for(Session, 'after_flush_postexec')
def refresh_scope(db, flush_context):
    u = db.info.get('principal')
    if u and u.role != 'admin':
        db.info['allowed_projects'] = list(db.scalars(select(ProjectMember.project_id).where(ProjectMember.user_id == u.id)))
