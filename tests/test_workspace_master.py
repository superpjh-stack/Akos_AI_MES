from app.api.access import get_principal
from app.api.main import app
from app.db.models import DocumentVersion, Project, ProjectDocument, User

BASE = '/api/workspace/master'
QUALITY = {
    'code': 'CURRENT', 'name': '용접전류', 'unit': 'A',
    'lower': 0, 'upper': 100, 'valid_from': '2026-12-05',
}
CODE = {'group': 'process', 'code': 'WELD', 'label': '용접'}


def test_quality_rejects_inverted_limits(client):
    response = client.post(f'{BASE}/quality', json={**QUALITY, 'lower': 120})
    assert response.status_code == 422


def test_duplicate_codes_are_rejected_without_changing_legacy_contract(client):
    legacy = client.get('/api/codes').json()
    assert client.post(f'{BASE}/codes', json=CODE).status_code == 201
    response = client.post(f'{BASE}/codes', json=CODE)
    assert response.status_code == 409
    assert response.json()['error']['code'] == 'duplicate_code'
    assert client.get('/api/codes').json() == legacy


def test_quality_revisions_are_preserved_and_stale_updates_conflict(client):
    path = f'{BASE}/quality'
    initial = client.post(path, json=QUALITY).json()
    previous = f"{path}/{initial['id']}"
    payload = {**QUALITY, 'version': initial['version'], 'lower': 10, 'valid_from': '2026-12-06'}
    response = client.put(previous, json=payload)
    assert response.status_code == 200
    revised = response.json()
    assert revised['revision'] == 2 and revised['id'] != initial['id']
    conflict = client.put(previous, json=payload)
    assert conflict.status_code == 409
    assert conflict.json()['error']['code'] == 'version_conflict'
    current, historical = client.get(path).json()['items']
    assert current['lower'] == 10
    assert client.get(path, params={'applied_on': '2026-12-05'}).json()['items'][0]['id'] == initial['id']
    assert client.get(path, params={'applied_on': '2026-12-06'}).json()['items'][0]['id'] == revised['id']
    assert historical['lower'] == 0 and historical['approved_by'] == '테스트 관리자 (test-admin)'
    assert client.post(f"{path}/{current['id']}/deactivate", json={'version': current['version']}).json()['active'] is False


def test_viewer_can_list_but_cannot_mutate(client):
    admin = app.dependency_overrides[get_principal]
    app.dependency_overrides[get_principal] = lambda: User(
        id=-2, username='test-viewer', display_name='조회', role='viewer', active=True)
    try:
        assert client.get(f'{BASE}/codes').status_code == 200
        for method, suffix, payload in [
            ('post', '/codes', CODE),
            ('put', '/codes/1', {**CODE, 'version': 1}),
            ('post', '/standards/1/approve', {'version': 1}),
            ('post', '/quality/1/deactivate', {'version': 1}),
        ]:
            assert getattr(client, method)(f'{BASE}{suffix}', json=payload).status_code == 403
    finally:
        app.dependency_overrides[get_principal] = admin


def test_work_standard_approval_and_revision_keep_document_and_steps(client, db):
    project = Project(project_code='MASTER-P', name='표준 프로젝트', customer='고객', industry='산업')
    db.add(project)
    db.flush()
    document = ProjectDocument(project_id=project.id, title='용접 도면', category='drawing')
    db.add(document)
    db.flush()
    evidence = DocumentVersion(project_id=project.id, document_id=document.id, revision=1,
                               filename='weld.pdf', extension='pdf', storage_key='master-test',
                               sha256='a' * 64, byte_size=1, uploaded_by='tester', review_status='approved')
    db.add(evidence)
    db.flush()
    path = f'{BASE}/standards'
    payload = {'code': 'S-WELD', 'process_code': 'WELD', 'product_code': 'P01',
               'ordered_steps': [{'instruction': '맞춤'}, {'instruction': '용접', 'condition': '100 A'}],
               'document_version_id': evidence.id, 'effective_on': '2026-12-05'}
    response = client.post(path, json=payload)
    assert response.status_code == 201
    draft = response.json()
    previous = f"{path}/{draft['id']}"
    accepted = client.post(f'{previous}/approve', json={'version': draft['version']})
    assert accepted.status_code == 200
    approved = accepted.json()
    assert approved['status'] == 'approved' and approved['approved_by'] == '테스트 관리자 (test-admin)'
    assert approved['document']['label'] == 'weld.pdf'
    assert approved['document']['href'] == f'/projects/{project.id}?tab=documents&version_id={evidence.id}'
    assert client.post(f'{previous}/approve', json={'version': draft['version']}).status_code == 409
    response = client.put(previous, json={**payload, 'version': approved['version'],
                                         'ordered_steps': list(reversed(payload['ordered_steps']))})
    assert response.status_code == 200
    revision = response.json()
    assert revision['status'] == 'draft' and revision['revision'] == 2
    current, history = client.get(path).json()['items']
    assert [step['instruction'] for step in current['ordered_steps']] == ['용접', '맞춤']
    assert [step['instruction'] for step in history['ordered_steps']] == ['맞춤', '용접']
    assert history['document_version_id'] == evidence.id and history['status'] == 'approved'

    applied = client.get(path, params={'applied_on': '2026-12-06'}).json()['items']
    assert [row['id'] for row in applied] == [approved['id']]
    assert client.post(path, json={**payload, 'code': 'S-INVALID', 'document_version_id': evidence.id + 1000}).status_code == 404
    admin = app.dependency_overrides[get_principal]
    app.dependency_overrides[get_principal] = lambda: User(
        id=-2, username='test-viewer', display_name='조회', role='viewer', active=True)
    try:
        scoped = client.get(path).json()['items']
        assert all(row['document_version_id'] is None and row['document'] is None for row in scoped)
        assert client.get(path, params={'project_id': project.id}).status_code == 403
    finally:
        app.dependency_overrides[get_principal] = admin


def test_quality_activity_filter_uses_selected_date(client):
    path = f'{BASE}/quality'
    response = client.post(path, json={**QUALITY, 'valid_from': '2020-01-01'})
    item = response.json()
    assert client.post(f"{path}/{item['id']}/deactivate", json={'version': item['version']}).status_code == 200
    query = {'applied_on': '2020-01-02'}
    active = client.get(path, params={**query, 'active': 'true'}).json()['items']
    inactive = client.get(path, params={**query, 'active': 'false'}).json()['items']
    assert [row['id'] for row in active] == [item['id']]
    assert active[0]['is_active_on'] is True
    assert inactive == []
    inactive_today = client.get(path, params={'applied_on': '2099-01-02', 'active': 'false'}).json()['items']
    assert [row['id'] for row in inactive_today] == [item['id']]
    assert inactive_today[0]['is_active_on'] is False


def test_operational_revision_can_be_retired_with_a_newer_draft(client):
    path = f'{BASE}/standards'
    payload = {'code': 'S-RETIRE', 'process_code': 'WELD', 'product_code': 'P01',
               'ordered_steps': [{'instruction': '용접'}], 'effective_on': '2020-01-01'}
    first = client.post(path, json=payload).json()
    previous = f"{path}/{first['id']}"
    approved = client.post(f'{previous}/approve', json={'version': first['version']}).json()
    draft = client.put(previous, json={**payload, 'version': approved['version']}).json()
    current = client.get(path, params={'status': 'approved'}).json()['items'][0]
    assert current['can_retire'] is True and current['is_current'] is False
    discarded = client.post(f"{path}/{draft['id']}/deactivate", json={'version': draft['version']})
    assert discarded.status_code == 200 and discarded.json()['active'] is False
    new_draft = client.put(f"{path}/{draft['id']}", json={**payload, 'version': discarded.json()['version']})
    assert new_draft.status_code == 200 and new_draft.json()['active'] is True
    assert new_draft.json()['revision'] == 3
    rows = client.get(path, params={'status': 'approved', 'applied_on': '2099-01-02'}).json()['items']
    assert [row['id'] for row in rows] == [approved['id']]
    stale = client.post(f'{previous}/deactivate', json={'version': first['version']})
    assert stale.status_code == 409
    retired = client.post(f'{previous}/deactivate', json={'version': approved['version']})
    assert retired.status_code == 200
    assert retired.json()['active'] is False and retired.json()['is_current'] is False
    assert client.get(path, params={'applied_on': '2099-01-02'}).json()['items'] == []
    assert [row['id'] for row in client.get(path, params={'status': 'approved'}).json()['items']] == [approved['id']]
    assert client.get(path, params={'status': 'typo'}).status_code == 422


def test_synthetic_approval_does_not_block_retiring_a_real_revision(client, db):
    project = Project(project_code='MASTER-SIM', name='가상 프로젝트', customer='고객',
                      industry='산업', is_synthetic=True)
    db.add(project)
    db.flush()
    document = ProjectDocument(project_id=project.id, title='가상 도면', category='drawing')
    db.add(document)
    db.flush()
    evidence = DocumentVersion(project_id=project.id, document_id=document.id, revision=1,
                               filename='simulation.pdf', extension='pdf', storage_key='master-sim',
                               sha256='b' * 64, byte_size=1, uploaded_by='tester', review_status='approved')
    db.add(evidence)
    db.flush()

    path = f'{BASE}/standards'
    payload = {'code': 'S-MIXED', 'process_code': 'WELD', 'product_code': 'P01',
               'ordered_steps': [{'instruction': '용접'}], 'effective_on': '2020-01-01'}
    real_draft = client.post(path, json=payload).json()
    previous = f"{path}/{real_draft['id']}"
    real = client.post(f'{previous}/approve', json={'version': real_draft['version']}).json()
    synthetic_draft = client.put(previous, json={
        **payload, 'version': real['version'], 'document_version_id': evidence.id,
    }).json()
    synthetic_response = client.post(f"{path}/{synthetic_draft['id']}/approve",
                                     json={'version': synthetic_draft['version']})
    assert synthetic_response.status_code == 200 and synthetic_response.json()['is_synthetic']
    query = {'applied_on': '2099-01-02'}
    real_rows = client.get(path, params=query).json()['items']
    assert [row['id'] for row in real_rows] == [real['id']]
    assert real_rows[0]['can_retire'] is True

    retired = client.post(f'{previous}/deactivate', json={'version': real['version']})
    assert retired.status_code == 200 and retired.json()['active'] is False
    assert client.get(path, params=query).json()['items'] == []
    mixed = client.get(path, params={**query, 'include_synthetic': 'true'}).json()['items']
    assert [row['id'] for row in mixed] == [synthetic_draft['id']]


def test_codes_search_name_code_and_spec_before_pagination(client):
    for payload in [dict(group='item',code='MOTOR-01',label='서보 모터',specification='750W 정격'),dict(group='equipment',code='EQ-01',label='조립 설비',specification='모터 체결'),dict(group='item',code='OTHER',label='베어링')]:
        assert client.post(BASE+'/codes',json=payload).status_code==201
    def search(**params):return client.get(BASE+'/codes',params=params).json()
    assert search(name='모터',page_size=1)['total']==2
    assert search(name='motor-01')['items'][0]['label']=='서보 모터'
    assert search(name='750W')['total']==1
    assert search(name='모터',group='equipment')['total']==1
    assert search(name='%')['total']==0
    assert search(name='모터',active=False)['total']==0
