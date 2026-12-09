"""인증·사용자·배정·보안 이력 API."""
from typing import Annotated, Literal
from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, func, select, text
from sqlalchemy.orm import Session

from app.api.dependencies import get_db
from app.db.models import User, AuthSession, Project, ProjectMember, SecurityAudit
from app.services import auth
from app.services.quotes import QuoteError

router = APIRouter(tags=['계정과 권한'])
DB = Depends(get_db, scope='function')
Username = Annotated[str, Field(min_length=3, max_length=64, pattern=r'^[a-z0-9][a-z0-9_.-]+$')]
Password = Annotated[str, Field(min_length=12, max_length=128)]
Role = Literal['admin', 'manager', 'estimator', 'buyer', 'quality', 'viewer']


class Login(BaseModel):
    username: Annotated[str, Field(min_length=1, max_length=64)]
    password: Annotated[str, Field(min_length=1, max_length=128)]


class Account(BaseModel):
    model_config = ConfigDict(extra='forbid')
    username: Username
    display_name: Annotated[str, Field(min_length=1, max_length=80)]
    password: Password
    role: Role = 'viewer'
    project_ids: list[int] = Field(default_factory=list, max_length=2000)


class AccountUpdate(BaseModel):
    model_config = ConfigDict(extra='forbid')
    role: Role
    active: bool
    project_ids: list[int] = Field(default_factory=list, max_length=2000)


def error(code, message, status):
    return JSONResponse({'error': {'code': code, 'message': message}}, status_code=status)


def admin(request):
    user = request.state.user
    if user.role != 'admin':
        raise QuoteError('forbidden', '관리자 권한이 필요합니다.', 403)
    return user


def add_user(db, data, role=None):
    if not data.display_name.strip():
        raise ValueError('표시 이름을 입력하세요')
    if db.scalar(select(User.id).where(User.username == data.username)):
        raise QuoteError('duplicate_user', '이미 사용 중인 사용자 ID입니다.', 409)
    ids = set(data.project_ids)
    found = set(db.scalars(select(Project.id).where(Project.id.in_(ids))))
    if found != ids:
        raise ValueError('존재하지 않는 프로젝트가 포함되어 있습니다')
    u = User(username=data.username, display_name=data.display_name.strip(), password_hash=auth.password_hash(data.password), role=role or data.role)
    db.add(u)
    db.flush()
    db.add_all(ProjectMember(user_id=u.id, project_id=i) for i in ids)
    db.flush()
    return u


@router.get('/api/status')
def status():
    return {'service': 'ACOS', 'authentication': 'required'}


@router.get('/api/auth/status')
def setup_status(db: Session = DB):
    return {'setup_required': db.scalar(select(func.count()).select_from(User)) == 0}


@router.post('/api/auth/bootstrap', status_code=201)
def bootstrap(data: Account, request: Request, db: Session = DB):
    if request.client.host not in {'127.0.0.1', '::1'}:
        raise QuoteError('local_only', '최초 계정은 로컬에서만 등록할 수 있습니다.', 403)
    db.execute(text('SELECT pg_advisory_xact_lock(26179533)'))
    if db.scalar(select(func.count()).select_from(User)):
        raise QuoteError('setup_closed', '최초 계정 등록이 이미 완료되었습니다.', 409)
    u = add_user(db, data, role='admin')
    auth.log(db, u.username, 'account.bootstrap', u.id)
    return auth.create_session(db, u)


@router.post('/api/auth/login')
def login(data: Login, db: Session = DB):
    result, status = auth.login(db, data.username.strip().lower(), data.password)
    if result is None:
        return error('login_limited' if status == 429 else 'login_failed',
                     '시도가 많습니다. 5분 후 다시 시도하세요.' if status == 429 else '계정 또는 비밀번호를 확인하세요.', status)
    return result


@router.get('/api/auth/me')
def me(request: Request, db: Session = DB):
    return auth.user_payload(db, request.state.user)


@router.post('/api/auth/logout')
def logout(request: Request, db: Session = DB):
    token = request.headers.get('authorization', '')[7:]
    db.execute(delete(AuthSession).where(AuthSession.token_hash == auth.token_hash(token)))
    auth.log(db, request.state.user.username, 'logout')
    return {'logged_out': True}


@router.get('/api/users')
def users(request: Request, db: Session = DB, role: Role | None = None, active: bool | None = None,
          page: Annotated[int | None, Query(ge=1)] = None, page_size: Annotated[int, Query(ge=1, le=100)] = 25,
          q: Annotated[str, Query(max_length=100)] = "", unassigned: bool = False):
    admin(request)
    unassigned_condition = (User.active & (User.role != 'admin') & ~select(ProjectMember.user_id).where(ProjectMember.user_id == User.id).exists())
    summary = dict(db.execute(select(func.count(User.id).label('total'),
        func.count(User.id).filter(User.active).label('active'),
        func.count(User.id).filter(~User.active).label('inactive'),
        func.count(User.id).filter(unassigned_condition).label('unassigned'))).mappings().one())
    query = select(User).order_by(User.id)
    if q.strip():
        term = q.strip().replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_')
        query = query.where(User.username.ilike(f'%{term}%', escape='\\') | User.display_name.ilike(f'%{term}%', escape='\\'))
    if unassigned:
        query = query.where(unassigned_condition)
    if role is not None:
        query = query.where(User.role == role)
    if active is not None:
        query = query.where(User.active == active)
    if page is None:
        return [auth.user_payload(db, u) for u in db.scalars(query)]
    total = db.scalar(select(func.count()).select_from(query.order_by(None).subquery()))
    items = [auth.user_payload(db, u) for u in db.scalars(query.offset((page - 1) * page_size).limit(page_size))]
    assignments = db.execute(select(ProjectMember.user_id, Project.id, Project.project_code, Project.name,
                                    Project.is_synthetic).join(Project, Project.id == ProjectMember.project_id)
                             .where(ProjectMember.user_id.in_([item['id'] for item in items])))
    labels = {item['id']: {} for item in items}
    for user_id, project_id, project_code, name, synthetic in assignments:
        labels[user_id][project_id] = f'{project_code} · {name}' + (' · 가상' if synthetic else '')
    for item in items:
        item['project_labels'] = labels[item['id']]
    return dict(items=items, total=total, page=page, page_size=page_size, summary=summary)


def _account_audit_details(db, before, after):
    before_ids = set(before['project_ids']) if before else set()
    after_ids = set(after['project_ids'])
    synthetic_ids = set(db.scalars(select(Project.id).where(
        Project.id.in_(before_ids | after_ids), Project.is_synthetic,
    )))
    changed = before_ids ^ after_ids
    account_changed = before is not None and any(before[key] != after[key] for key in ('role', 'active'))
    return dict(before=before, after=after, synthetic_project_ids=sorted(synthetic_ids),
                is_synthetic=bool(changed) and changed <= synthetic_ids and not account_changed)


@router.post('/api/users', status_code=201)
def create_user(data: Account, request: Request, db: Session = DB):
    who = admin(request)
    u = add_user(db, data)
    payload = auth.user_payload(db, u)
    auth.log(db, who.username, 'account.created', u.username, details=_account_audit_details(db, None, payload))
    return payload


@router.put('/api/users/{user_id}')
def update_user(user_id: int, data: AccountUpdate, request: Request, db: Session = DB):
    who = admin(request)
    db.execute(text('SELECT pg_advisory_xact_lock(26179533)'))
    u = db.get(User, user_id)
    if u is None:
        raise QuoteError('not_found', '계정이 없습니다.', 404)
    if u.id == who.id and (not data.active or data.role != 'admin'):
        raise ValueError('현재 관리자 자신의 관리자 권한과 활성 상태는 해제할 수 없습니다')
    ids = set(data.project_ids)
    if set(db.scalars(select(Project.id).where(Project.id.in_(ids)))) != ids:
        raise ValueError('존재하지 않는 프로젝트가 포함되어 있습니다')
    before = auth.user_payload(db, u)
    u.role, u.active = data.role, data.active
    db.execute(delete(ProjectMember).where(ProjectMember.user_id == u.id))
    db.add_all(ProjectMember(user_id=u.id, project_id=i) for i in ids)
    db.execute(delete(AuthSession).where(AuthSession.user_id == u.id))
    after = auth.user_payload(db, u)
    auth.log(db, who.username, 'account.access_changed', u.username, details=_account_audit_details(db, before, after))
    return after


@router.get('/api/security-audit')
def audit(request: Request, db: Session = DB):
    admin(request)
    return [{'at': x.created_at.isoformat(), 'actor': x.actor, 'action': x.action, 'target': x.target}
            for x in db.scalars(select(SecurityAudit).order_by(SecurityAudit.id.desc()).limit(200))]
