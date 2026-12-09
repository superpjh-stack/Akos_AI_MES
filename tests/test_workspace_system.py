from app.api.access import get_principal
from app.db.models import User

ROOT = '/api/workspace/system'


def test_system_permissions_and_public_preferences(client):
    client.app.dependency_overrides[get_principal] = lambda: User(
        id=-2, username='viewer', display_name='Viewer', role='viewer', active=True,
    )
    assert client.put(ROOT + '/settings', json={'values': {'default_page_size': 50}}).status_code == 403
    for path in ('settings', 'logs', 'connections', 'notifications'):
        assert client.get(f'{ROOT}/{path}').status_code == 403
    assert client.get('/api/workspace/ui-preferences').json() == {'default_page_size': 25}


def test_settings_audit_and_immutable_logs(client, monkeypatch):
    from app import config

    secret = 'postgresql://private:secret@example.test'
    monkeypatch.setattr(config, 'DATABASE_URL', secret)
    rejected = client.put(ROOT + '/settings', json={'values': {'DATABASE_URL': secret}})
    assert rejected.status_code == 422 and secret not in rejected.text
    for key, value in (('equipment_stale_minutes', 0), ('default_page_size', 30),
                       ('notification_retention_days', 366), ('equipment_stale_minutes', None)):
        assert client.put(ROOT + '/settings', json={'values': {key: value}, 'version': 0}).status_code == 422
    assert client.put(ROOT + '/settings', json={
        'values': {'equipment_stale_minutes': 1, 'default_page_size': 50}, 'version': 0,
    }).status_code == 200
    assert client.put(ROOT + '/settings', json={
        'values': {'equipment_stale_minutes': 2}, 'version': 0,
    }).status_code == 409
    assert client.get('/api/workspace/ui-preferences').json() == {'default_page_size': 50}
    logs = client.get(ROOT + '/logs', params={'action': 'system.settings_changed'}).json()
    assert logs['page_size'] == 50
    assert client.get(ROOT + '/logs', params={'page_size': 10}).json()['page_size'] == 10
    audit = logs['items'][0]
    assert 'test-admin' in audit['actor']
    assert audit['details']['before']['equipment_stale_minutes'] == 5
    assert audit['details']['after']['equipment_stale_minutes'] == 1
    for method in ('PUT', 'DELETE'):
        assert client.request(method, ROOT + '/logs').status_code == 405
    assert secret not in client.get(ROOT + '/connections').text
    assert secret not in client.get(ROOT + '/settings').text
    assert all(set(row) == {'service', 'status', 'last_seen', 'description'}
               for row in client.get(ROOT + '/connections').json())


def test_settings_change_equipment_staleness_on_both_screens(client, db):
    from datetime import UTC, datetime, timedelta

    from app.db.workspace_models import MasterCode
    from tests.test_platform import new_project

    project = new_project(client)
    db.add(MasterCode(group='equipment', code='STALE-TEST', label='설비'))
    db.flush()
    observations = '/api/workspace/equipment/observations'
    payload = dict(project_id=project, equipment_code='STALE-TEST', state='running',
                   observed_at=(datetime.now(UTC) - timedelta(minutes=3)).isoformat(), work_hours=0)
    assert client.post(observations, json=payload).json()['stale'] is False
    assert client.put(ROOT + '/settings', json={'values': {'equipment_stale_minutes': 2}, 'version': 0}).is_success
    events = client.get(observations, params={'project_id': project}).json()
    assert events['stale_minutes'] == events['items'][0]['stale_minutes'] == 2
    assert events['items'][0]['stale'] is True
    assert events['items'][0]['work_hours'] == 0
    dashboard = client.get('/api/workspace/analytics/equipment', params={'project_id': project}).json()
    assert dashboard['stale_minutes'] == 2
    [state] = dashboard['equipment']['items']
    assert state['current_state'] == 'unknown' and state['state'] == 'running'
    preview = client.post(ROOT + '/notifications/preview', json=dict(
        kind='equipment_stale', threshold=1, project_id=project,
        recipient_role='viewer', channel='in_app', enabled=True,
    )).json()
    assert preview['observed_count'] == 1


def test_notification_preview_scoping_versions_and_immutable_audit(client, db):
    from sqlalchemy import select

    from app.db.models import ProjectMember, SecurityAudit
    from app.db.workspace_models import NotificationRule
    from app.services import auth
    from tests.test_platform import fat, new_project, order

    visible = new_project(client, 'VISIBLE')
    private = new_project(client, 'PRIVATE')
    synthetic = new_project(client, 'SYNTHETIC', synthetic=True)
    for project in (visible, private, synthetic):
        assert fat(client, project).is_success
    assert order(client, visible).is_success
    failed = fat(client, visible, item_code='RETEST').json()
    assert fat(client, visible, previous_id=failed['id'], item_code='RETEST', action='조치', result='PASS').is_success
    viewer = User(username='rule-viewer', display_name='조회자', role='viewer', password_hash='unused')
    db.add(viewer)
    db.flush()
    db.add(ProjectMember(project_id=visible, user_id=viewer.id))
    db.flush()

    body = dict(kind='fat_failures', threshold=1, project_id=visible,
                recipient_role='viewer', channel='in_app', enabled=True)
    rules = ROOT + '/notifications'
    assert client.post(rules + '/preview', json=body | {'kind': 'purchase_delays'}).json()['observed_count'] == 1
    assert client.post(rules + '/preview', json=body | {'project_id': None}).json()['observed_count'] == 2
    assert client.post(rules + '/preview', json=body | {'project_id': synthetic}).json()['observed_count'] == 0
    preview = client.post(rules + '/preview', json=body).json()
    assert preview['observed_count'] == 1 and preview['recipient_count'] == 1 and preview['status'] == 'eligible'
    assert client.post(rules + '/preview', json=body | {'threshold': 2}).json()['status'] == 'below_threshold'
    assert client.post(rules + '/preview', json=body | {'channel': 'external_unconnected'}).json()['status'] == 'unconnected'
    assert list(db.scalars(select(NotificationRule))) == []
    assert list(db.scalars(select(SecurityAudit))) == []

    ids = {}
    for project in (None, visible, synthetic, private):
        response = client.post(rules, json=body | {'project_id': project})
        assert response.status_code == 201, response.text
        ids[project] = response.json()['id']
    assert client.get(rules, params={'page_size': 1}).json()['total'] == 3
    assert client.get(rules, params={'scope': 'global'}).json()['items'][0]['id'] == ids[None]
    named = client.get(rules, params={'project_id': visible}).json()['items'][0]
    assert named['project_label'] and '#' + str(visible) != named['project_label']
    edit = rules + f'/{ids[visible]}'
    result = client.put(edit, json=body | {'version': 1, 'enabled': False}).json()
    assert result['version'] == 2 and result['enabled'] is False
    assert client.put(edit, json=body | {'version': 1}).status_code == 409
    log = client.get(ROOT + '/logs', params={'project_id': visible, 'action': 'notification.updated'}).json()
    assert log['total'] == 1
    assert log['items'][0]['details']['before']['enabled'] is True

    auth.scope(db, viewer)
    assert set(db.scalars(select(NotificationRule.id))) == {ids[None], ids[visible]}
    client.app.dependency_overrides[get_principal] = lambda: viewer
    assert client.post(rules + '/preview', json=body).status_code == 403


def test_operation_filters_apply_before_pagination(client):
    from tests.test_platform import new_project, order

    first = new_project(client, 'FIRST')
    second = new_project(client, 'SECOND')
    synthetic = new_project(client, 'SYNTHETIC', synthetic=True)
    for project in (first, second, synthetic):
        assert order(client, project).is_success
    params = {'kind': 'operation', 'action': 'purchase.created', 'page_size': 1}
    response = client.get(ROOT + '/logs', params=params | {'project_id': first})
    assert response.status_code == 200, response.text
    data = response.json()
    assert data['total'] == 1 and data['items'][0]['project_id'] == first
    assert client.get(ROOT + '/logs', params=params).json()['total'] == 2
    assert client.get(ROOT + '/logs', params=params | {'include_synthetic': True}).json()['total'] == 3
    choices = client.get(ROOT + '/references/projects', params={'search': 'SECOND', 'page_size': 1}).json()
    assert choices['total'] == 1 and choices['items'][0]['id'] == second


def test_accounts_paginate_role_and_status_filters_with_assignment_audit(client):
    from tests.test_platform import new_project

    assigned = new_project(client)
    data = dict(display_name='담당자', password='test-password-1234', project_ids=[assigned])
    for username, role in [('buyer-one', 'buyer'), ('viewer-one', 'viewer'), ('viewer-two', 'viewer')]:
        created = client.post('/api/users', json=data | dict(username=username, role=role))
        assert created.status_code == 201, created.text
    archived = client.put(f"/api/users/{created.json()['id']}", json={
        'role': 'viewer', 'active': False, 'project_ids': [],
    })
    assert archived.is_success
    result = client.get('/api/users', params=dict(role='viewer', active=True, page=1, page_size=1)).json()
    assert result['total'] == 1
    assert result['items'][0]['username'] == 'viewer-one'
    assert str(assigned) in result['items'][0]['project_labels']
    assert isinstance(client.get('/api/users').json(), list)
    data = client.get(ROOT + '/logs', params={
        'project_id': assigned, 'action': 'account.access_changed',
    }).json()
    assert data['total'] == 1
    assert data['items'][0]['details']['before']['project_ids'] == [assigned]
    assert 'test-password-1234' not in str(data)


def test_synthetic_audit_provenance_survives_assignment_changes_and_project_deletion(client, db):
    from sqlalchemy import delete

    from app.db.models import OperationAudit, Project
    from app.db.workspace_models import MasterCode
    from tests.test_platform import new_project

    real = new_project(client, 'REAL-AUDIT')
    synthetic = new_project(client, 'SYNTH-AUDIT', synthetic=True)
    data = dict(display_name='조회 담당자', password='test-password-1234', role='viewer')
    only = client.post('/api/users', json=data | dict(username='synthetic-only', project_ids=[synthetic])).json()
    mixed = client.post('/api/users', json=data | dict(username='mixed-assignments', project_ids=[real, synthetic])).json()
    assert client.put(f"/api/users/{mixed['id']}", json=dict(role='viewer', active=True, project_ids=[real])).is_success
    assert client.put(f"/api/users/{only['id']}", json=dict(role='buyer', active=True, project_ids=[synthetic])).is_success
    code = MasterCode(group='process', code='SYNTH-AUDIT', label='가상 공정', is_synthetic=True)
    db.add(code)
    db.flush()
    response = client.post(f'/api/workspace/master/codes/{code.id}/deactivate', json={'version': code.version})
    assert response.status_code == 200, response.text
    db.execute(delete(OperationAudit).where(OperationAudit.project_id == synthetic))
    db.execute(delete(Project).where(Project.id == synthetic))

    def rows(**params):
        return client.get(ROOT + '/logs', params=params).json()['items']

    assert [(row['target'], row['action']) for row in rows(action='account.')] == [
        ('synthetic-only', 'account.access_changed'), ('mixed-assignments', 'account.created'),
    ]
    all_rows = rows(include_synthetic=True)
    assert sorted(row['action'] for row in all_rows if row['is_synthetic']) == [
        'account.access_changed', 'account.created', 'master.deactivated',
    ]
    mixed_event = next(row for row in all_rows if row['target'] == 'mixed-assignments' and row['action'] == 'account.created')
    assert mixed_event['details']['synthetic_project_ids'] == [synthetic]
    assert not mixed_event['is_synthetic']
    real_change = next(row for row in all_rows if row['target'] == 'synthetic-only' and row['action'] == 'account.access_changed')
    assert real_change['details']['synthetic_project_ids'] == [synthetic]
    assert not real_change['is_synthetic']
    assert rows(action='master.deactivated') == []


def test_settings_lock_keeps_other_asgi_requests_responsive(client, engine):
    import asyncio
    from threading import Event, Thread

    from httpx import ASGITransport, AsyncClient
    from sqlalchemy import event, text
    from sqlalchemy.orm import Session

    from app.api.dependencies import get_db

    lock_sql = 'SELECT pg_advisory_xact_lock(7260120506)'
    locked = Event()
    release = Event()
    timed_out = Event()

    def hold_lock():
        with engine.begin() as conn:
            conn.execute(text(lock_sql))
            locked.set()
            if not release.wait(4):
                timed_out.set()

    def request_session():
        # Independent connections for the concurrent ASGI requests. Writes are rolled back.
        with Session(engine) as session:
            yield session

    worker = Thread(target=hold_lock)
    worker.start()
    try:
        assert locked.wait(4)
        client.app.dependency_overrides[get_db] = request_session

        async def exercise():
            loop = asyncio.get_running_loop()
            attempted = asyncio.Event()

            def observe_lock(conn, cursor, statement, parameters, context, executemany):
                if statement == lock_sql:
                    loop.call_soon_threadsafe(attempted.set)

            event.listen(engine, 'before_cursor_execute', observe_lock)
            try:
                async with AsyncClient(transport=ASGITransport(app=client.app), base_url='http://testserver') as http:
                    pending = asyncio.create_task(http.put(ROOT + '/settings', json={
                        'values': {'default_page_size': 50}, 'version': 0,
                    }))
                    try:
                        await asyncio.wait_for(attempted.wait(), timeout=3)
                        response = await http.get('/api/status')
                        assert response.status_code == 200
                        assert not timed_out.is_set() and not pending.done()
                    finally:
                        release.set()
                        assert (await pending).status_code == 200
            finally:
                event.remove(engine, 'before_cursor_execute', observe_lock)

        asyncio.run(exercise())
    finally:
        release.set()
        worker.join(timeout=5)


def test_operation_logs_use_recorded_decision_and_snapshot_provenance(client, db):
    from app.db.models import FatResult
    from app.services.operations import audit
    from tests.test_platform import fat, new_project

    pid = new_project(client)
    trial = fat(client, pid).json()['id']
    db.get(FatResult, trial).is_synthetic = True
    db.flush()
    response = client.post('/api/workspace/agents/decisions', json=dict(
        project_id=pid, issue='시험 판정', rationale='재시험 검토', selected_option='재시험',
        options=[dict(label=option, quality_impact='품질 확인', delivery_impact='당일') for option in ('재시험', '검토')],
        evidence_ids=[dict(kind='fat_result', id=trial)], include_synthetic=True))
    assert response.status_code == 201 and response.json()['is_synthetic']
    for action, details in [('process.old', {}), ('process.real', {'after': {'is_synthetic': False}}),
                            ('process.before', {'before': {'is_synthetic': True}}),
                            ('process.after', {'after': {'is_synthetic': True}})]:
        audit(db, pid, '기록', action, 1, details)
    def logs(include):
        return {r['action']: r['is_synthetic'] for r in client.get(ROOT + '/logs', params={
            'kind': 'operation', 'project_id': pid, 'include_synthetic': include}).json()['items']}
    genuine = logs(False)
    assert {'process.real', 'process.old'} <= genuine.keys() and not any(genuine.values())
    assert {k for k, synthetic in logs(True).items() if synthetic} == {
        'agent.decision_recorded', 'process.before', 'process.after'}
    assert not {'agent.decision_recorded', 'process.before', 'process.after'} & genuine.keys()


def test_account_search_and_unassigned_summary(client):
    data=dict(display_name='구매 테스트',password='Test-password-123',role='buyer',project_ids=[])
    account=client.post('/api/users',json=data|{'username':'buyer_find'}).json()
    assert 'id' in account
    response=client.get('/api/users',params={'page':1,'q':'구매 테스트','unassigned':True})
    assert response.status_code==200,response.text
    assert [r['id'] for r in response.json()['items']]==[account['id']]
    assert response.json()['summary']['unassigned']>=1
    assert client.get('/api/users',params={'page':1,'q':'buyer_find'}).json()['total']==1
    assert client.get('/api/users',params={'page':1,'q':'%'}).json()['total']==0
    client.put(f"/api/users/{account['id']}",json={'role':'buyer','active':False,'project_ids':[]})
    assert client.get('/api/users',params={'page':1,'q':'buyer_find','unassigned':True}).json()['total']==0


def test_logs_target_search_preserves_kind_and_scope(client, db):
    from app.db.models import SecurityAudit, OperationAudit
    from tests.test_platform import new_project
    project=new_project(client,'LOG-TARGET')
    db.add(SecurityAudit(actor='test-admin',action='login.failed',target='buyer_test',details={}))
    db.add(OperationAudit(project_id=project,actor='test-admin',action='purchase.updated',entity_id=91234,details={}))
    db.flush()
    result=client.get(ROOT+'/logs',params={'kind':'security','target':'buyer_test'}).json()
    assert result['total']==1 and result['items'][0]['target']=='buyer_test'
    assert client.get(ROOT+'/logs',params={'kind':'security','target':'%'}).json()['total']==0
    result=client.get(ROOT+'/logs',params={'kind':'operation','target':'91234','project_id':project}).json()
    assert result['total']==1 and result['items'][0]['action']=='purchase.updated'
    assert client.get(ROOT+'/logs',params={'kind':'operation','target':'buyer_test'}).json()['total']==0
