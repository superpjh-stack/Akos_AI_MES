from datetime import timedelta
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.api.access import get_principal
from app.api.main import app
from app.db.models import User, AuthSession, ProjectMember, SecurityAudit
from app.services import auth
from app.api.auth import Account, add_user
from tests.nonghyup import api_body

PASSWORD = 'test-only-password-2026'


@pytest.fixture
def secure(client):
    app.dependency_overrides.pop(get_principal)
    auth._failures.clear()
    c = TestClient(app, client=('127.0.0.1', 54321))
    yield c
    c.close()
    auth._failures.clear()


def account(db, username, role='viewer', projects=()):
    db.info.clear()  # 테스트 준비 단계의 직접 관리자 작업
    return add_user(db, Account(username=username, display_name=username, password=PASSWORD, role=role, project_ids=list(projects)))


def token(c, username):
    r = c.post('/api/auth/login', json={'username':username,'password':PASSWORD})
    assert r.status_code == 200, r.text
    return {'Authorization': 'Bearer '+r.json()['token']}


def setup_projects(c, db):
    account(db, 'admin-test','admin')
    headers = token(c, 'admin-test')
    ids=[]
    for code in ('VISIBLE','PRIVATE'):
        body = api_body()
        body['project'] |= {'name':code,'project_code':code}
        r=c.post('/api/quotes',json=body,headers=headers)
        assert r.status_code==200,r.text
        ids.append((r.json()['project_id'],r.json()['id']))
    return ids, headers


def test_no_auth_on_all_business_paths(secure):
    for path in ['/api/projects','/api/quotes','/api/platform/overview','/api/settings','/api/models/active','/api/users','/api/health']:
        assert secure.get(path).status_code == 401, path
    assert secure.get('/api/status').status_code == 200
    assert secure.get('/api/auth/status').json()['setup_required']
    assert secure.get('/api/status',headers={'host':'evil.example'}).status_code == 400


def test_bootstrap_once_and_secret_storage(secure,db):
    data={'username':'first-admin','display_name':'첫 관리자','password':PASSWORD,'role':'viewer'}
    r=secure.post('/api/auth/bootstrap',json=data)
    assert r.status_code == 201,r.text
    raw=r.json()['token']
    assert r.json()['user']['role']=='admin'
    assert secure.post('/api/auth/bootstrap',json=data).status_code==409
    u=db.scalar(select(User))
    assert u.password_hash != PASSWORD and auth.verify_password(PASSWORD,u.password_hash)
    session=db.scalar(select(AuthSession))
    assert session.token_hash==auth.token_hash(raw) and session.token_hash!=raw
    assert 'password' not in r.json()['user']
    assert not secure.get('/api/auth/status').json()['setup_required']


def test_scoped_lists_aggregates_and_direct_id_access(secure,db):
    ((pa,qa),(pb,qb)),admin=setup_projects(secure,db)
    account(db,'estimate-user','estimator',[pa])
    headers=token(secure,'estimate-user')
    for path in ['/api/projects','/api/quotes','/api/platform/projects','/api/analytics/profitability']:
        r=secure.get(path,headers=headers)
        assert r.status_code==200,r.text
        assert 'PRIVATE' not in r.text
    assert secure.get('/api/platform/overview',headers=headers).json()['project_count']==1
    assert secure.get(f'/api/projects/{pb}',headers=headers).status_code==403
    assert secure.get(f'/api/quotes/{qb}',headers=headers).status_code in (403,404)
    assert secure.post('/api/quotes',headers=headers,json={'project_id':pb}).status_code==403
    assert secure.get(f'/api/quotes/{qa}',headers=headers).status_code==200
    assert secure.post(f'/api/quotes/{qa}/confirm',headers=headers,json={'confirmed_by':'forged-admin'}).status_code==403
    assert secure.post('/api/models/train',headers=headers,json={}).status_code==403
    assert secure.put('/api/settings',headers=headers,json={'target_margin':0}).status_code==403
    assert secure.get('/api/users',headers=headers).status_code==403


def test_purchase_permission_and_authenticated_actor(secure,db):
    ((pa,qa),(pb,qb)),admin=setup_projects(secure,db)
    account(db,'buyer-user','buyer',[pa])
    account(db,'viewer-user','viewer',[pa])
    buyer,viewer=token(secure,'buyer-user'),token(secure,'viewer-user')
    body={'reference':'PO-1','material':'검증 자재','supplier':'검증 공급사','quantity':'10','unit':'EA',
          'ordered_on':'2026-01-01','needed_on':'2026-01-10','recorded_by':'forged-admin'}
    path=f'/api/platform/projects/{pa}/purchases'
    assert secure.post(path,json=body,headers=viewer).status_code==403
    result=secure.post(path,json=body,headers=buyer)
    assert result.status_code==201,result.text
    oid=result.json()['id']
    detail=secure.get(f'/api/platform/projects/{pa}',headers=buyer).json()
    assert detail['audit'][0]['actor']=='buyer-user (buyer-user)'
    assert secure.post(f'/api/platform/projects/{pb}/purchases',json=body,headers=buyer).status_code==403
    assert secure.get('/api/quotes',headers=buyer).status_code==403
    account(db,'outside-user','buyer',[pb])
    outside=token(secure,'outside-user')
    r=secure.post(f'/api/platform/purchases/{oid}/receipts',headers=outside,
       json={'reference':'REC','quantity':'1','received_on':'2026-01-02','lot':'LOT','recorded_by':'fake'})
    assert r.status_code in (403,404)
    assert secure.get('/api/platform/purchases',headers=outside).json()==[]


def test_access_change_revokes_sessions_and_prevents_self_lockout(secure,db):
    ((pa,qa),(pb,qb)),admin=setup_projects(secure,db)
    user=account(db,'viewer-user','viewer',[pa])
    old=token(secure,'viewer-user')
    assert secure.put(f'/api/users/{user.id}',headers=admin,json={'role':'viewer','active':True,'project_ids':[pb]}).status_code==200
    assert secure.get('/api/auth/me',headers=old).status_code==401
    new=token(secure,'viewer-user')
    assert secure.get(f'/api/platform/projects/{pa}',headers=new).status_code==403
    assert secure.get(f'/api/platform/projects/{pb}',headers=new).status_code==200
    admin_id=secure.get('/api/auth/me',headers=admin).json()['id']
    assert secure.put(f'/api/users/{admin_id}',headers=admin,json={'role':'viewer','active':False,'project_ids':[]}).status_code==400


def test_logout_expiry_disabled_and_login_throttle(secure,db):
    u=account(db,'test-user')
    headers=token(secure,'test-user')
    assert secure.post('/api/auth/logout',headers=headers).status_code==200
    assert secure.get('/api/auth/me',headers=headers).status_code==401
    headers=token(secure,'test-user')
    row=db.scalar(select(AuthSession).where(AuthSession.user_id==u.id))
    row.expires_at=auth.utcnow()-timedelta(seconds=1);db.flush()
    assert secure.get('/api/auth/me',headers=headers).status_code==401
    headers=token(secure,'test-user')
    u.active=False;db.flush()
    assert secure.get('/api/auth/me',headers=headers).status_code==401
    for _ in range(5):
        assert secure.post('/api/auth/login',json={'username':'missing','password':'wrong-password'}).status_code==401
    assert secure.post('/api/auth/login',json={'username':'missing','password':'wrong-password'}).status_code==429
    assert all('wrong-password' not in a.actor+a.action+a.target for a in db.scalars(select(SecurityAudit)))


def test_estimator_new_project_granted_without_cross_project_leak(secure,db):
    ((pa,qa),(pb,qb)),admin=setup_projects(secure,db)
    u=account(db,'estimate-user','estimator',[pa])
    headers=token(secure,'estimate-user')
    r=secure.post('/api/quotes',headers=headers,json={'project':{'name':'NEW','customer':'검증','industry':'자동차'}})
    assert r.status_code==200,r.text
    pid=r.json()['project_id']
    assert secure.get(f'/api/platform/projects/{pid}',headers=headers).status_code==200
    assert secure.get('/api/platform/overview',headers=headers).json()['project_count']==2


def test_fat_roles_filters_and_project_membership(secure,db):
    ((pa,qa),(pb,qb)),admin=setup_projects(secure,db)
    account(db,'quality-user','quality',[pa])
    account(db,'buyer-user','buyer',[pa])
    quality,buyer=token(secure,'quality-user'),token(secure,'buyer-user')
    body={'item_code':'TEST','standard':'v1','tested_on':'2026-01-10','result':'FAIL','issue':'검증 실패','recorded_by':'fake'}
    path=f'/api/platform/projects/{pa}/fat'
    assert secure.post(path,headers=buyer,json=body).status_code==403
    assert secure.post(path,headers=quality,json=body).status_code==201
    assert secure.post(f'/api/platform/projects/{pb}/fat',headers=admin,json=body).status_code==201
    result=secure.get('/api/platform/fat-results?tested_on=2026-01-10&result=FAIL',headers=quality)
    assert result.status_code==200,result.text
    assert len(result.json())==1 and result.json()[0]['project_id']==pa
    assert result.json()[0]['recorded_by']=='quality-user (quality-user)'
    assert secure.get('/api/platform/fat-results?tested_on=2026-01-11',headers=quality).json()==[]


def test_manager_confirmation_uses_authenticated_identity(secure,db):
    ((pa,qa),(pb,qb)),admin=setup_projects(secure,db)
    account(db,'manager-user','manager',[pa])
    headers=token(secure,'manager-user')
    r=secure.post(f'/api/quotes/{qa}/confirm',headers=headers,json={'confirmed_by':'forged-admin'})
    assert r.status_code==200,r.text
    assert r.json()['confirmed_by']=='manager-user (manager-user)'


@pytest.mark.parametrize('role', ['buyer', 'quality', 'viewer'])
def test_quote_costs_require_quote_read_role(secure, db, role):
    from datetime import date
    from app.db.models import Budget, Settlement
    from app.services.operations import audit

    ((pid, qid), _), admin = setup_projects(secure, db)
    account(db, 'cost-test', role, [pid])
    db.add_all([
        Budget(project_id=pid, contract_amount=1234567, total_cost=1234567),
        Settlement(project_id=pid, actual_cost=1234567, delivered_date=date(2026, 3, 22), actual_days=0),
    ])
    audit(db, pid, 'system', 'quote.updated', qid, {'amount': 1234567})
    audit(db, pid, 'system', 'purchase.created', 1, {'reference': 'PO', 'amount': 1234567})
    restricted = token(secure, 'cost-test')
    for endpoint in ('profitability', 'risky-quotes', 'prediction-vs-actual', 'quote-time'):
        assert secure.get(f'/api/analytics/{endpoint}', headers=restricted).status_code == 403
        assert secure.get(f'/api/analytics/{endpoint}', headers=admin).status_code == 200

    operations = secure.get(f'/api/platform/projects/{pid}', headers=restricted).json()
    assert operations['quotes'][0]['id'] == qid
    assert 'amount' not in operations['quotes'][0]
    assert 'quote.updated' not in [row['action'] for row in operations['audit']]
    assert operations['audit'][0]['details'] == {'reference': 'PO'}
    project = secure.get(f'/api/projects/{pid}', headers=restricted).json()
    assert 'quote_amount' not in project and 'actual_cost' not in project
    assert 'budget' not in project
    assert project['settlement']['actual_days'] == 0 and 'actual_cost' not in project['settlement']
    assert '1234567' not in str(project)
    assert 'total_amount' not in project['quotes'][0]
    assert 'quote_amount' not in secure.get('/api/projects', headers=restricted).json()['items'][0]
    assert 'amount' in secure.get(f'/api/platform/projects/{pid}', headers=admin).json()['quotes'][0]
    assert 'total_amount' in secure.get(f'/api/projects/{pid}', headers=admin).json()['quotes'][0]


def test_estimator_cannot_read_other_projects_from_saved_prediction_evidence(secure, db):
    from app.db.models import ModelVersion, Prediction, Quote

    ((visible, qid), (private, _)), admin = setup_projects(secure, db)
    account(db, 'prediction-reader', 'estimator', [visible])
    db.add(Prediction(
        quote=db.get(Quote, qid), model_version=ModelVersion(version=1, data_stage='real', eval_data='real'),
        cost_pred=10, cost_low=8, cost_high=12, days_pred=20, days_low=18, days_high=22,
        formula_cost=10, features={'total_units': 0}, similar=[
            {'project_id': private, 'project_code': 'PRIVATE', 'quote_amount': 1234567},
        ],
    ))
    db.flush()
    estimator = token(secure, 'prediction-reader')
    assert secure.get(f'/api/quotes/{qid}', headers=admin).json()['prediction']['similar'][0]['project_id'] == private
    assert secure.get(f'/api/quotes/{qid}', headers=estimator).json()['prediction']['similar'] == []
    history = secure.get(f'/api/quotes/{qid}/predictions', headers=estimator)
    assert history.status_code == 200, history.text
    assert history.json()['items'][0]['inputs'] == [{'key': 'total_units', 'label': '총 대수', 'value': 0}]
    assert 'PRIVATE' not in history.text
    for path in ('/api/quotes?page=1&page_size=5', '/api/projects?summary=true&page=1&size=5'):
        listing = secure.get(path, headers=estimator)
        assert listing.status_code == 200, listing.text
        assert listing.json()['total'] == 1
        assert 'PRIVATE' not in listing.text


@pytest.mark.parametrize('prefix', ['', '/factory'])
def test_legacy_policy_uses_application_routes(secure, db, prefix):
    from fastapi import FastAPI

    # Exercise the deployed app's handlers through the same routing stack as a mounted service.
    parent = FastAPI()
    parent.mount(prefix or '/', app)
    http = TestClient(parent, base_url=f'http://testserver{prefix}')
    ((pid, _), _), admin = setup_projects(secure, db)
    account(db, 'restricted', 'viewer', [pid])
    account(db, 'estimate', 'estimator', [pid])
    assert http.get('/api/auth/status').status_code == 200
    viewer = token(http, 'restricted')
    estimator = token(http, 'estimate')
    for path in ('profitability', 'prediction-vs-actual'):
        url = '/api/analytics/' + path
        assert http.get(url, headers=viewer, params={'project_id': pid}).status_code == 403
        assert http.get(url, headers=estimator, params={'project_id': pid}).is_success
    settings = {'target_margin': 0.22}
    assert http.put('/api/settings', headers=estimator, json=settings).status_code == 403
    assert http.put('/api/settings', headers=admin, json=settings).is_success
    assert http.get('/api/settings', headers=estimator).json()['target_margin'] == 0.22
    http.close()


@pytest.mark.parametrize('role', ['buyer', 'quality', 'viewer', 'estimator'])
def test_financial_settings_read_roles_without_project_assignments(secure, db, role):
    account(db, 'settings-user', role)
    response = secure.get('/api/settings', headers=token(secure, 'settings-user'))
    if role == 'estimator':
        assert response.is_success and {'md_price', 'profit_rate', 'target_margin'} <= response.json().keys()
    else:
        assert response.status_code == 403 and 'target_margin' not in response.text
