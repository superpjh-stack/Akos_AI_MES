from tests.test_platform import new_project, order, receipt

BASE = '/api/workspace/process'


def plan_data(project_id, **changes):
    return dict(project_id=project_id, process_code='ASSEMBLY', planned_quantity=5,
                unit='EA', planned_hours=0, due_on='2026-12-01', approved=True) | changes


def result_data(project_id, **changes):
    return dict(project_id=project_id, process_code='ASSEMBLY', quantity=1, unit='EA', hours=0,
                is_rework=False, started_at='2026-12-01T12:00:00+09:00',
                ended_at='2026-12-01T13:00:00+09:00') | changes


def create(client, collection, data):
    response = client.post(f'{BASE}/{collection}', json=data)
    assert response.status_code == 201, response.text
    return response.json()


def test_reversed_work_times_are_rejected(client):
    pid = new_project(client)
    assert client.post(f'{BASE}/results', json=result_data(
        pid, ended_at='2026-12-01T11:00:00+09:00')).status_code == 422
    assert client.post(f'{BASE}/results', json=result_data(
        pid, ended_at='2026-12-01T13:00:00')).status_code == 422


def test_process_references_inventory_and_audit(client):
    pid = new_project(client)
    other = new_project(client, 'OTHER')
    plan = create(client, 'plans', plan_data(pid))
    assert client.post(f'{BASE}/results', json=result_data(other, plan_id=plan['id'])).status_code == 403
    result = create(client, 'results', result_data(pid, plan_id=plan['id'], operator='작업자 A'))
    order_id = order(client, pid).json()['id']
    receipt(client, order_id, '5')
    stock = client.get(f'{BASE}/receipts').json()['items'][0]
    data = dict(project_id=pid, receipt_id=stock['id'], result_id=result['id'], quantity='4.25', unit='EA')
    outside_result = create(client, 'results', result_data(other))
    assert client.post(f'{BASE}/material-usages', json=data | {
        'project_id': other, 'result_id': outside_result['id']}).status_code == 403
    usage = create(client, 'material-usages', data)
    assert client.post(f'{BASE}/material-usages', json=data).status_code == 409
    assert client.post(f"{BASE}/results/{result['id']}/cancel", json={'version': 1}).status_code == 409
    url = f"{BASE}/material-usages/{usage['id']}"
    assert client.put(url, json=data | {'quantity': 5, 'version': 1}).status_code == 200
    assert client.post(url + '/cancel', json={'version': 1}).status_code == 409
    assert client.post(url + '/cancel', json={'version': 2}).status_code == 200
    create(client, 'material-usages', data | {'quantity': 5})
    history = client.get(f'{BASE}/history', params={'lot': 'LOT-01'}).json()['items']
    assert {row['action'] for row in history} >= {'receipt.created', 'process.material-usages.cancelled'}
    assert any('test-admin' in row['actor'] for row in history)


def test_analysis_scope_filters_and_zero(client):
    pid = new_project(client)
    synthetic = new_project(client, 'SYNTH-PROC', synthetic=True)
    create(client, 'plans', plan_data(pid))
    create(client, 'results', result_data(pid, operator='A'))
    create(client, 'results', result_data(synthetic, hours=10, is_rework=True, operator='B'))
    assert client.get(f'{BASE}/results', params={'operator': 'B'}).json()['total'] == 0
    assert client.get(f'{BASE}/results', params={'operator': 'B', 'include_synthetic': True}).json()['total'] == 1
    data = client.get(f'{BASE}/analysis', params={'start': '2026-12-01', 'end': '2026-12-01'}).json()
    metrics = {entry['key']: entry['value'] for entry in data['metrics']}
    assert metrics['actual_hours'] == 0
    assert metrics['rework_rate'] == 0
    assert metrics['lead_time_hours'] == 1
    empty = client.get(f'{BASE}/analysis', params={'operator': 'nobody'}).json()
    assert next(entry for entry in empty['metrics'] if entry['key'] == 'actual_hours')['value'] is None


def test_condition_revision_keeps_the_exact_approved_standard(client):
    pid = new_project(client)
    standards = '/api/workspace/master/standards'
    standard_data = dict(code='S-ASSEMBLY', process_code='ASSEMBLY', product_code='P01',
                         ordered_steps=[{'instruction': '조립'}], effective_on='2026-12-01')
    draft = client.post(standards, json=standard_data).json()
    condition = dict(project_id=pid, process_code='ASSEMBLY', part_code='P01', parameter='압력',
                     value=0, unit='bar', lower=0, upper=5, applied_on='2026-12-05',
                     standard_id=draft['id'])
    assert client.post(f'{BASE}/conditions', json=condition).status_code == 422
    approved = client.post(f"{standards}/{draft['id']}/approve", json={'version': draft['version']}).json()
    assert client.post(f'{BASE}/conditions', json=condition | {'applied_on': '2026-11-30'}).status_code == 422
    assert client.post(f'{BASE}/conditions', json=condition | {'lower': 6}).status_code == 422
    first = create(client, 'conditions', condition)
    assert first['standard_id'] == approved['id'] and first['value'] == 0 and first['lower'] == 0
    row_url = f"{BASE}/conditions/{first['id']}"
    revised = client.put(row_url, json=condition | {'value': 2, 'version': first['version']}).json()
    assert revised['previous_id'] == first['id'] and revised['revision'] == 2
    assert client.post(row_url + '/cancel', json={'version': first['version']}).status_code == 409
    assert client.get(f'{BASE}/conditions').json()['items'][1]['value'] == 0
    create(client, 'conditions', condition | {'parameter': '온도', 'value': 7, 'lower': None})
    create(client, 'conditions', condition | {'parameter': '속도', 'lower': None, 'upper': None})
    removed = create(client, 'conditions', condition | {'value': 99})
    assert client.post(f"{BASE}/conditions/{removed['id']}/cancel", json={'version': removed['version']}).status_code == 200
    params = {'project_id': pid, 'condition_status': 'current', 'page_size': 1}
    page = client.get(f'{BASE}/conditions', params=params).json()
    assert page['total'] == 3 and len(page['items']) == 1
    assert page['summary'] == {'current': 3, 'outside': 1, 'missing': 1}
    outside = client.get(f'{BASE}/conditions', params=params | {'condition_judgment': 'outside'}).json()
    assert outside['total'] == 1 and outside['items'][0]['parameter'] == '온도'
    assert outside['summary'] == page['summary']
    assert client.get(f'{BASE}/conditions', params=params | {'condition_judgment': 'within'}).json()['total'] == 1
    history = client.get(f'{BASE}/conditions', params=params | {'condition_status': 'previous'}).json()
    assert history['total'] == 1 and history['items'][0]['id'] == first['id']



def test_project_scope_applies_to_queries_and_related_writes(client, db):
    from app.api.access import get_principal
    from app.api.main import app
    from app.db.models import ProjectMember, User

    pid = new_project(client)
    other = new_project(client, 'OUTSIDE')
    plan = create(client, 'plans', plan_data(other))
    create(client, 'results', result_data(pid))
    create(client, 'results', result_data(other, hours=5))
    manager = User(username='manager-proc', display_name='공정 관리자', password_hash='unused', role='manager')
    viewer = User(username='viewer-proc', display_name='공정 조회', password_hash='unused', role='viewer')
    db.add_all([manager, viewer])
    db.flush()
    db.add_all([ProjectMember(user_id=user.id, project_id=pid) for user in [manager, viewer]])
    db.flush()
    admin_override = app.dependency_overrides[get_principal]
    try:
        app.dependency_overrides[get_principal] = lambda: manager
        assert client.get(f'{BASE}/results').json()['total'] == 1
        assert client.get(f'{BASE}/history').json()['total'] == 1
        assert client.get(f'{BASE}/analysis', params={'project_id': other}).status_code == 403
        assert client.post(f'{BASE}/results', json=result_data(pid, plan_id=plan['id'])).status_code == 403
        assert client.post(f'{BASE}/plans', json=plan_data(other)).status_code == 403
        create(client, 'plans', plan_data(pid))
        app.dependency_overrides[get_principal] = lambda: viewer
        assert client.get(f'{BASE}/plans').json()['total'] == 1
        assert client.get(f'{BASE}/receipts').status_code == 200
        assert client.post(f'{BASE}/plans', json=plan_data(pid)).status_code == 403
    finally:
        app.dependency_overrides[get_principal] = admin_override


def test_superseded_standard_cannot_be_selected_for_new_work(client):
    pid = new_project(client)
    standards = '/api/workspace/master/standards'
    data = dict(code='SUPERSEDED-ASSEMBLY', process_code='ASSEMBLY', product_code='P01',
                ordered_steps=[{'instruction': '조립'}], effective_on='2026-12-01')
    draft = client.post(standards, json=data).json()
    initial = client.post(f"{standards}/{draft['id']}/approve", json={'version': draft['version']}).json()
    next_draft = client.put(f"{standards}/{draft['id']}", json=data | {
        'version': initial['version'], 'effective_on': '2026-12-03',
    }).json()
    successor = client.post(f"{standards}/{next_draft['id']}/approve", json={'version': next_draft['version']}).json()
    condition = dict(project_id=pid, process_code='ASSEMBLY', part_code='P01', parameter='압력', value=0,
                     unit='bar', applied_on='2026-12-02', standard_id=initial['id'])
    first = create(client, 'conditions', condition)
    assert client.post(f'{BASE}/conditions', json=condition | {'applied_on': '2026-12-05'}).status_code == 422
    create(client, 'conditions', condition | {'applied_on': '2026-12-05', 'standard_id': successor['id']})
    assert any(row['id'] == first['id'] and row['standard_id'] == initial['id']
               for row in client.get(f'{BASE}/conditions').json()['items'])


def test_reference_search_and_paging_use_active_rows(client):
    pid = new_project(client)
    first = create(client, 'plans', plan_data(pid, process_code='WELD-A'))
    second = create(client, 'plans', plan_data(pid, process_code='WELD-B'))
    cancelled = create(client, 'plans', plan_data(pid, process_code='WELD-C'))
    assert client.post(f"{BASE}/plans/{cancelled['id']}/cancel", json={'version': 1}).status_code == 200
    params = dict(project_id=pid, search='WELD', page_size=1)
    one = client.get(f'{BASE}/references/plans', params=params).json()
    two = client.get(f'{BASE}/references/plans', params=params | {'page': 2}).json()
    assert one['total'] == two['total'] == 2
    assert {one['items'][0]['id'], two['items'][0]['id']} == {first['id'], second['id']}


def test_evidence_pages_cover_all_inputs_without_changing_metrics(client):
    pid = new_project(client)
    create(client, 'plans', plan_data(pid))
    create(client, 'results', result_data(pid, hours=2))
    create(client, 'results', result_data(pid, hours=3))
    params = dict(project_id=pid, page_size=1)
    pages = [client.get(f'{BASE}/analysis', params=params | {'page': index}).json() for index in range(1, 5)]
    assert all(page['evidence_total'] == 3 and page['metrics'] == pages[0]['metrics'] for page in pages)
    assert all(len(page['evidence']) == 1 for page in pages[:3])
    assert len({(page['evidence'][0]['kind'], page['evidence'][0]['id']) for page in pages[:3]}) == 3
    assert pages[3]['evidence'] == []


def test_standard_choices_scope_attached_evidence_before_pagination(client, db):
    from app.api.access import get_principal
    from app.api.main import app
    from app.db.models import DocumentVersion, ProjectDocument, ProjectMember, User

    own = new_project(client)
    other = new_project(client, 'OTHER-STANDARDS')
    standards = '/api/workspace/master/standards'
    ids = {}
    for code, project_id in [('A-OUTSIDE', other), ('B-OWN', own), ('C-GLOBAL', None)]:
        document_id = None
        if project_id is not None:
            document = ProjectDocument(project_id=project_id, title=code, category='drawing')
            db.add(document)
            db.flush()
            version = DocumentVersion(project_id=project_id, document_id=document.id, revision=1,
                                      filename=f'{code}.pdf', extension='pdf', storage_key=code,
                                      sha256='a' * 64, byte_size=1, uploaded_by='tester', review_status='approved')
            db.add(version)
            db.flush()
            document_id = version.id
        row = client.post(standards, json=dict(
            code=code, process_code='ASSEMBLY', product_code='P01', ordered_steps=[{'instruction': '조립'}],
            document_version_id=document_id, effective_on='2026-12-01',
        )).json()
        assert client.post(f"{standards}/{row['id']}/approve", json={'version': row['version']}).status_code == 200
        ids[code] = row['id']

    manager = User(username='scoped-standards', display_name='공정 관리자', password_hash='unused', role='manager')
    db.add(manager)
    db.flush()
    db.add(ProjectMember(user_id=manager.id, project_id=own))
    db.flush()
    admin = app.dependency_overrides[get_principal]
    app.dependency_overrides[get_principal] = lambda: manager
    try:
        query = dict(project_id=own, process_code='ASSEMBLY', part_code='P01', applied_on='2026-12-05', page_size=1)
        first = client.get(f'{BASE}/references/standards', params=query).json()
        later = client.get(f'{BASE}/references/standards', params=query | {'page': 2}).json()
        assert first['total'] == later['total'] == 2
        assert first['items'][0]['id'] == ids['B-OWN']
        assert later['items'][0]['id'] == ids['C-GLOBAL']
        assert 'document_version_id' not in first['items'][0]
        assert client.get(f'{BASE}/references/standards', params=query | {'project_id': other}).status_code == 403
    finally:
        app.dependency_overrides[get_principal] = admin


def test_result_summary_excludes_cancelled_and_groups_units_across_pages(client):
    pid = new_project(client)
    plan = create(client, 'plans', plan_data(pid))
    create(client, 'results', result_data(pid, plan_id=plan['id'], quantity=2, hours=1))
    create(client, 'results', result_data(pid, unit='KG', quantity=3, hours=2, is_rework=True))
    cancelled = create(client, 'results', result_data(pid, quantity=99, hours=99))
    assert client.post(f"{BASE}/results/{cancelled['id']}/cancel", json={'version': 1}).status_code == 200
    response = client.get(f'{BASE}/results', params={'project_id': pid, 'page_size': 1}).json()
    assert response['total'] == 3 and len(response['items']) == 1
    assert response['summary'] == {'total': 2, 'rework': 1, 'unlinked': 1, 'hours': 3}
    assert response['quantities'] == [{'unit': 'EA', 'quantity': 2}, {'unit': 'KG', 'quantity': 3}]
    filtered = client.get(f'{BASE}/results', params={'project_id': pid, 'plan_id': plan['id']}).json()
    assert filtered['summary'] == {'total': 1, 'rework': 0, 'unlinked': 0, 'hours': 1}


def test_history_summary_filters_and_order_span_pages(client):
    pid = new_project(client)
    body = result_data(pid, lot='TRACE-TEST')
    row = create(client, 'results', body)
    changed = client.put(f"{BASE}/results/{row['id']}", json=body | {'quantity': 2, 'version': row['version']}).json()
    assert client.post(f"{BASE}/results/{row['id']}/cancel", json={'version': changed['version']}).status_code == 200
    filters = {'project_id': pid, 'lot': 'TRACE-TEST', 'page_size': 1}
    latest = client.get(f'{BASE}/history', params=filters).json()
    assert latest['total'] == 3 and latest['items'][0]['action'] == 'process.results.cancelled'
    assert latest['summary'] == {'total': 3, 'changed': 1, 'cancelled': 1}
    oldest = client.get(f'{BASE}/history', params=filters | {'history_order': 'oldest'}).json()
    assert oldest['items'][0]['action'] == 'process.results.created'
    updates = client.get(f'{BASE}/history', params=filters | {'history_change': 'changed', 'history_kind': 'results'}).json()
    assert updates['total'] == 1 and updates['summary'] == latest['summary']
    assert updates['items'][0]['before']['quantity'] == '1.000'
    assert client.get(f'{BASE}/history', params=filters | {'history_kind': 'receipt'}).json()['total'] == 0
