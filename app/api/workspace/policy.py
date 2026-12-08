"""화면 영역과 집계의 명시적 역할·프로젝트 권한."""

from dataclasses import dataclass

from fastapi import Depends, Request
from sqlalchemy import true
from sqlalchemy.orm import Session

from app.api.access import DB
from app.services import auth
from app.services.quotes import QuoteError

_PROJECT_READERS = frozenset(auth.ROLES)
READ_ROLES = {
    'dashboard': _PROJECT_READERS,
    'projects': _PROJECT_READERS,
    'process': _PROJECT_READERS,
    'purchase': _PROJECT_READERS,
    'fat': _PROJECT_READERS,
    'quotes': auth.QUOTE_READ_ROLES,
    'master': _PROJECT_READERS,
    'system': {'admin'},
    'ui-preferences': _PROJECT_READERS,
    'kpi': _PROJECT_READERS,
    'kpi-settings': {'admin'},
    'data': _PROJECT_READERS,
    'data-export': _PROJECT_READERS,
    'training': {'admin'},
    'recommendations': _PROJECT_READERS,
    'decisions': _PROJECT_READERS,
    'questions': _PROJECT_READERS,
}
WRITE_ROLES = {
    'data-export': _PROJECT_READERS,
    'process': {'manager'},
    'purchase': {'manager', 'buyer'},
    'fat': {'manager', 'quality'},
    'quotes': {'manager', 'estimator'},
    'master': set(),
    'system': set(),
    'kpi-settings': set(),
    'training': set(),
    'recommendations': {'manager', 'estimator', 'buyer', 'quality'},
    'decisions': {'manager'},
    'questions': {'manager', 'estimator', 'buyer', 'quality', 'viewer'},
}


def require_area(db: Session, area: str, write: bool) -> None:
    principal = db.info.get('principal')
    if principal is None:
        raise QuoteError('authentication_required', '로그인이 필요합니다.', 401)
    allowed = principal.role in READ_ROLES.get(area, ())
    if write:
        allowed = allowed and area in WRITE_ROLES and (
            principal.role == 'admin' or principal.role in WRITE_ROLES[area]
        )
    if not allowed:
        raise QuoteError('forbidden', '이 업무를 사용할 권한이 없습니다.', 403)


require_project = auth.require_project


def project_scope(db: Session, project_column):
    """카운트, 집계, 조인에도 명시적으로 사용할 프로젝트 조건."""
    if db.info.get('principal') is None:
        raise QuoteError('authentication_required', '로그인이 필요합니다.', 401)
    allowed = db.info['allowed_projects']
    return true() if allowed is None else project_column.in_(allowed)


def global_or_project_scope(db: Session, project_column):
    return project_column.is_(None) | project_scope(db, project_column)


def actor(db: Session) -> str:
    """감사 기록에는 요청 세션의 사용자만 사용한다."""
    if db.info.get('principal') is None:
        raise QuoteError('authentication_required', '로그인이 필요합니다.', 401)
    return auth.actor(db, fallback='')


@dataclass(frozen=True)
class AreaAccess:
    area: str

    async def __call__(self, request: Request, db: Session = DB) -> None:
        require_area(db, self.area, write=request.method not in {'GET', 'HEAD', 'OPTIONS'})


def area_access(area: str):
    """업무 라우터 또는 개별 엔드포인트의 dependencies에 등록한다."""
    return Depends(AreaAccess(area))


async def require_area_declaration(request: Request) -> None:
    """모든 업무 엔드포인트에 역할 검사를 명시해야 한다."""
    route = request.scope.get('route')
    if not any(isinstance(item.dependency, AreaAccess) for item in getattr(route, 'dependencies', ())):
        raise QuoteError('forbidden', '업무 권한이 등록되지 않았습니다.', 403)
