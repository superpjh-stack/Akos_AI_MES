"""모든 API에 적용되는 인증·역할 검사. 공개 경로는 명시적으로 한정한다."""
from fastapi import Depends, Request
from sqlalchemy.orm import Session
from starlette._utils import get_route_path

from app.api.dependencies import get_db
from app.db.models import Quote, PurchaseOrder
from app.services import auth
from app.services.quotes import QuoteError

DB = Depends(get_db, scope='function')
PUBLIC = {'/api/auth/status', '/api/auth/login', '/api/auth/bootstrap', '/api/status'}


def get_principal(request: Request, db: Session = DB):
    db.info.pop('principal', None)
    db.info.pop('allowed_projects', None)
    if get_route_path(request.scope) in PUBLIC:
        return None
    header = request.headers.get('authorization', '')
    if not header.startswith('Bearer '):
        raise QuoteError('authentication_required', '로그인이 필요합니다.', 401)
    return auth.authenticated(db, header[7:])


async def authorize(request: Request, user=Depends(get_principal), db: Session = DB):
    if user is None:
        return
    auth.scope(db, user)
    request.state.user = user
    path = get_route_path(request.scope)
    write = request.method not in {'GET', 'HEAD', 'OPTIONS'}
    if path.startswith('/api/auth/'):
        return  # 관리 API는 라우터에서 관리자 권한을 별도 검사
    if path.startswith(('/api/users', '/api/security-audit')):
        if user.role != 'admin':
            raise QuoteError('forbidden', '관리자 권한이 필요합니다.', 403)
        return
    if path.startswith(('/api/models', '/api/synthetic', '/api/ingest')):
        if user.role != 'admin' and path != '/api/models/active':
            raise QuoteError('forbidden', '모델·일괄 적재는 관리자만 사용할 수 있습니다.', 403)
    if path == '/api/settings' and write and user.role != 'admin':
        raise QuoteError('forbidden', '기준정보 변경은 관리자만 가능합니다.', 403)
    quote_data = path == '/api/settings' or path.startswith(('/api/quotes', '/api/analytics/'))
    if quote_data and not auth.can_read_quotes(db):
        raise QuoteError('forbidden', '견적 담당 권한이 필요합니다.', 403)
    if path.startswith('/api/quotes'):
        area = 'approve' if path.endswith('/confirm') else 'quotes'
    elif path.startswith('/api/projects'):
        area = 'projects'
    elif path.startswith('/api/platform'):
        area = 'fat' if path.endswith('/fat') else ('purchase' if '/purchases' in path else 'projects')
    else:
        area = None
    if write and area and not auth.can_write(user, area):
        raise QuoteError('forbidden', '이 업무를 변경할 권한이 없습니다.', 403)
    params = request.path_params
    if 'project_id' in params:
        auth.require_project(db, int(params['project_id']))
    if 'quote_id' in params:
        q = db.get(Quote, int(params['quote_id']))
        if q is None:
            raise QuoteError('not_found', '견적을 찾을 수 없습니다.', 404)
        auth.require_project(db, q.project_id)
    if 'purchase_id' in params:
        p = db.get(PurchaseOrder, int(params['purchase_id']))
        if p is None:
            raise QuoteError('not_found', '발주행을 찾을 수 없습니다.', 404)
        auth.require_project(db, p.project_id)
    if path == '/api/quotes' and write:
        body = await request.json()
        if body.get('project_id'):
            auth.require_project(db, int(body['project_id']))
