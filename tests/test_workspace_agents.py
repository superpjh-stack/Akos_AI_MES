from sqlalchemy import delete, select

from app.api.access import get_principal
from app.db.models import ProjectMember, User
from tests.test_platform import fat, new_project, order

ROOT = '/api/workspace/agents'
RULES = '/api/workspace/system/notifications'


def question(client, pid, kind=None, **kwargs):
    return client.post(ROOT + '/questions', json=dict(
        project_id=pid, area='all', question='구매 지연 건수는?', query_type=kind,
    ) | kwargs)


def account(db, role, pid, username):
    user = User(username=username, display_name=username, password_hash='unused', role=role, active=True)
    db.add(user)
    db.flush()
    db.add(ProjectMember(project_id=pid, user_id=user.id))
    db.flush()
    return user


def login(client, user):
    client.app.dependency_overrides[get_principal] = lambda: user


def test_explicit_structured_sources_and_unconnected(client):
    pid = new_project(client)
    oid = order(client, pid).json()['id']
    fid = fat(client, pid).json()['id']
    plain = question(client, pid)
    assert plain.status_code == 201, plain.text
    assert plain.json()['mode'] == 'unconnected' and plain.json()['evidence'] == []
    for kind, source in [('purchase_delays', oid), ('fat_failures', fid), ('quality_summary', fid)]:
        result = question(client, pid, kind).json()
        assert result['mode'] == 'structured' and result['metrics'] and result['as_of']
        assert result['evidence'][0]['id'] == source
        assert f'record_id={source}' in result['evidence'][0]['href']
    past = question(client, pid, 'quality_summary', end='2025-01-10').json()
    assert past['metrics'][0]['value'] is None and not past['evidence']
    assert question(client, pid, 'made_up').status_code == 422
    assert question(client, pid, 'purchase_delays', area='fat').status_code == 422


def test_question_owner_membership_requery_and_synthetic(client, db):
    pid = new_project(client)
    synth = new_project(client, 'SYN', synthetic=True)
    assert question(client, synth).status_code == 404
    assert question(client, synth, include_synthetic=True).json()['is_synthetic']
    a = account(db, 'viewer', pid, 'owner')
    b = account(db, 'manager', pid, 'peer')
    login(client, a)
    saved = question(client, pid, 'process_progress', start='2025-01-01', end='2025-02-01').json()
    path = f"{ROOT}/questions/{saved['id']}"
    rerun = client.post(path + '/requery').json()
    assert rerun['start'] == saved['start'] and rerun['end'] == saved['end']
    login(client, b)
    assert client.get(path).status_code == client.post(path + '/requery').status_code == 404
    assert client.get(ROOT + '/questions').json()['total'] == 0
    login(client, a)
    db.execute(delete(ProjectMember).where(ProjectMember.user_id == a.id))
    db.flush()
    assert client.get(path).status_code == client.post(path + '/requery').status_code == 404
    assert client.get(ROOT + '/questions').json()['total'] == 0


def test_decisions_use_only_project_sources_recheck_and_omit_costs(client, db):
    from app.db.models import FatResult
    pid, other = new_project(client), new_project(client, 'PRIVATE')
    fid = fat(client, pid).json()['id']
    foreign = fat(client, other).json()['id']
    option = dict(delivery_impact='당일', quality_impact='재검토', cost_impact='비공개원가 917원')
    body = dict(project_id=pid, issue='시험 조치 검토', options=[option | {'label': t} for t in ('보완', '재시험')],
                evidence_ids=[dict(kind='fat_result', id=fid)], selected_option='보완', rationale='조치 자료 확인')
    assert client.post(ROOT + '/decisions', json=body | {'evidence_ids': [dict(kind='fat_result', id=foreign)]}).status_code == 404
    response = client.post(ROOT + '/decisions', json=body)
    assert response.status_code == 201 and '비공개원가' in response.text
    stored = question(client, pid, 'fat_failures').json()
    viewer = account(db, 'viewer', pid, 'review-reader')
    login(client, viewer)
    assert client.post(ROOT + '/decisions', json=body).status_code == 403
    listed = client.get(ROOT + '/decisions')
    assert listed.json()['total'] == 1 and '비공개원가' not in listed.text and 'cost_impact' not in listed.text
    assert '비공개원가' not in client.get(f'/api/platform/projects/{pid}').text
    # Moving a source away invalidates historical evidence even when its owner still has the original project.
    login(client, User(id=-1, username='admin', display_name='admin', active=True, role='admin'))
    source = db.get(FatResult, fid)
    source.project_id = other
    db.flush()
    assert client.get(ROOT + '/decisions').json()['total'] == 0
    assert client.get(ROOT + '/questions').json()['total'] == 0
    assert client.get(f"{ROOT}/questions/{stored['id']}").status_code == 404


def test_recommendations_global_threshold_scope_dedup_permissions_retention(client, db):
    from datetime import UTC, datetime, timedelta
    from app.db.workspace_models import Recommendation, NotificationRule

    pid, other = new_project(client), new_project(client, 'PRIVATE')
    purchase = order(client, pid).json()['id']
    order(client, other)
    manager = account(db, 'manager', pid, 'recipient')
    outsider = account(db, 'manager', other, 'other-recipient')
    viewer = account(db, 'viewer', pid, 'reader')
    body = dict(project_id=None, kind='purchase_delays', threshold=2, channel='in_app', enabled=True, recipient_role='manager')
    for changes in ({}, {'project_id': pid}, {'enabled': False}, {'channel': 'external_unconnected'},
                    {'threshold': 1, 'recipient_role': 'viewer'}):
        assert client.post(RULES, json=body | changes).status_code == 201
    path = ROOT + '/recommendations'
    login(client, manager)
    response = client.get(path)
    assert response.status_code == 200, response.text
    [item] = response.json()['items']
    assert item['entity_id'] == purchase and item['project_id'] == pid
    assert 'observed_count' not in item
    url = f"{path}/{item['id']}"
    invalid = client.put(url, json=dict(status='done', assignee=outsider.id, version=1))
    assert invalid.status_code == 422, invalid.text
    assert client.get(url + '/assignees').json()['total'] == 1
    edit = dict(status='snoozed', assignee=manager.id, version=1)
    assert client.put(url, json=edit).json()['status'] == 'snoozed'
    assert client.put(url, json=edit).status_code == 409
    assert client.get(path).json()['items'][0]['status'] == 'snoozed'
    login(client, viewer)
    [own] = client.get(path).json()['items']
    assert own['id'] != item['id'] and client.put(f"{path}/{own['id']}", json=edit).status_code == 403
    assert client.get(url + '/assignees').status_code == 404
    login(client, manager)
    saved = db.get(Recommendation, item['id'])
    saved.created_at = datetime.now(UTC) - timedelta(days=91)
    db.flush()
    assert client.get(path).json()['total'] == 0
    assert client.put(url, json=edit).status_code == 404
    saved.created_at = datetime.now(UTC)
    rule = db.get(NotificationRule, item['rule_id'])
    rule.project_id = other
    db.flush()
    assert client.get(path).json()['total'] == 0
    assert client.put(url, json=edit).status_code == 404


def test_rule_sources_latest_fat_stale_equipment_synthetic_and_external(client, db):
    from datetime import UTC, datetime, timedelta
    from app.db.workspace_models import EquipmentObservation

    pid = new_project(client)
    sid = new_project(client, 'SYN', synthetic=True)
    root_fail = fat(client, pid).json()['id']
    fat(client, pid, previous_id=root_fail, result='PASS', action='조치 완료')
    live_fail = fat(client, pid, item_code='ACTIVE').json()['id']
    sim_fail = fat(client, sid).json()['id']
    now = datetime.now(UTC)
    old = EquipmentObservation(project_id=pid, equipment_code='STALE', observed_at=now-timedelta(hours=1),
                               recorded_by='담당자', source='manual', state='running')
    replaced = EquipmentObservation(project_id=pid, equipment_code='STALE', observed_at=now-timedelta(days=2),
                                    recorded_by='담당자', source='manual', state='idle')
    db.add_all([old, replaced])
    db.flush()
    body = dict(project_id=None, threshold=1, channel='in_app', enabled=True, recipient_role='admin')
    for kind in ('fat_failures', 'equipment_stale'):
        assert client.post(RULES, json=body | {'kind': kind}).is_success
    path = ROOT + '/recommendations'
    records = client.get(path).json()['items']
    assert {(r['kind'], r['entity_id']) for r in records} == {('fat_failures', live_fail), ('equipment_stale', old.id)}
    augmented = client.get(path, params={'include_synthetic': True}).json()['items']
    [synthetic] = [r for r in augmented if r['is_synthetic']]
    assert synthetic['entity_id'] == sim_fail and 'include_synthetic=true' in synthetic['evidence']['href']
    assert client.get(path, params={'severity': 'critical'}).json()['total'] == 1
    assert client.put(f"{path}/{synthetic['id']}", json=dict(version=1, status='done')).status_code == 404


def test_requery_refreshes_current_values_and_admin_can_read_user_history(client, db):
    project = new_project(client)
    viewer = account(db, 'viewer', project, 'asker')
    admin = User(id=-1, username='admin', display_name='관리자', role='admin', active=True)
    login(client, viewer)
    record = question(client, project, 'purchase_delays').json()
    assert record['metrics'][0]['value'] == 0
    login(client, admin)
    oid = order(client, project).json()['id']
    listed = client.get(ROOT + '/questions', params={'user_id': viewer.id, 'mode': 'structured'}).json()
    assert listed['total'] == 1 and listed['items'][0]['metrics'][0]['value'] == 0
    fresh = client.post(f"{ROOT}/questions/{record['id']}/requery").json()
    assert fresh['metrics'][0]['value'] == 1 and fresh['evidence'][0]['id'] == oid
    assert fresh['user_id'] == admin.id and fresh['id'] != record['id']
    pick = client.get(ROOT + '/decisions/evidence', params={'kind': 'purchase_order', 'project_id': project, 'choice_id': oid})
    assert pick.json()['items'][0]['id'] == oid


def test_snapshot_rechecks_denominator_evidence_beyond_displayed_page(client, db):
    from app.db.models import FatResult

    pid, other = new_project(client), new_project(client, 'MOVED')
    passed = fat(client, pid, item_code='PASSED', result='PASS', issue='').json()['id']
    failed = fat(client, pid).json()['id']
    row = question(client, pid, 'fat_failures').json()
    path = f"{ROOT}/questions/{row['id']}"
    assert row['metrics'][0]['value'] == 50 and row['evidence_total'] == 2
    assert client.get(path, params={'page_size': 1}).json()['evidence'][0]['id'] == failed
    second = client.get(path, params={'page_size': 1, 'page': 2}).json()
    assert second['evidence'][0]['id'] == passed
    db.get(FatResult, passed).project_id = other
    db.flush()
    assert client.get(path, params={'page_size': 1}).status_code == 404
    assert client.get(ROOT + '/questions').json()['total'] == 0


def test_purchase_snapshot_full_balance_sources_and_current_receipt_scope(client, db):
    from urllib.parse import urlsplit

    from app.db.models import GoodsReceipt
    from tests.test_platform import receipt

    pid = new_project(client)
    other = new_project(client, 'OTHER')
    oid = order(client, pid).json()['id']
    private_order = order(client, other).json()['id']
    receipt(client, oid, '2.500', ref='REAL')
    receipt(client, oid, '8.000', ref='SIM')
    records = list(db.scalars(select(GoodsReceipt).where(GoodsReceipt.purchase_id == oid).order_by(GoodsReceipt.id)))
    records[1].is_synthetic = True
    db.flush()
    real = question(client, pid, 'purchase_delays').json()
    augmented = question(client, pid, 'purchase_delays', include_synthetic=True).json()
    real_receipt, synth_receipt = records
    assert real['metrics'][0]['value'] == 1
    assert {(e['kind'], e['id']) for e in real['evidence']} == {
        ('purchase_order', oid), ('goods_receipt', real_receipt.id)}
    assert augmented['metrics'][0]['value'] == 0 and augmented['synthetic_count'] == 1 and augmented['is_synthetic']
    assert augmented['evidence_total'] == 3
    for include, expected_remaining, count, completed in [(False, '8.000', 0, 0), (True, '0.000', 1, 1)]:
        params = {'project_id': pid, 'include_synthetic': include, 'record_id': oid}
        risks = client.get('/api/workspace/procurement/risks', params=params).json()
        source = client.get('/api/workspace/procurement/orders', params=params).json()['items'][0]
        assert risks['items'] == [source] and source['remaining'] == expected_remaining
        assert not source['is_synthetic'] and source['synthetic_receipts'] == count
        supplier = risks['suppliers'][0]
        assert supplier['synthetic_orders'] == 0 and supplier['orders_with_synthetic_receipts'] == count
        assert supplier['completed'] == completed
        receipts = client.get('/api/workspace/procurement/material-history', params=params).json()['items']
        assert {r['id'] for r in receipts} == ({real_receipt.id, synth_receipt.id} if include else {real_receipt.id})
    [linked_order] = [e for e in augmented['evidence'] if e['kind'] == 'purchase_order']
    original_order = client.get('/api/workspace/procurement/orders?' + urlsplit(linked_order['href']).query).json()
    assert original_order['items'][0]['remaining'] == '0.000' and not linked_order['is_synthetic']
    [linked] = [e for e in augmented['evidence'] if e['kind'] == 'goods_receipt' and e['id'] == synth_receipt.id]
    assert '가상' in linked['label'] and 'include_synthetic=true' in linked['href']
    dest = urlsplit(linked['href'])
    assert dest.path == '/procurement/materials'
    result = client.get('/api/workspace/procurement/material-history?' + dest.query).json()
    assert [r['id'] for r in result['items']] == [synth_receipt.id]
    assert [r['id'] for r in client.get(ROOT+'/questions').json()['items']] == [real['id']]
    path = ROOT + '/questions/' + str(augmented['id'])
    assert client.get(path).status_code == 404
    assert client.get(path+'?include_synthetic=true').is_success
    synth_receipt.purchase_id = private_order
    db.flush()
    assert client.get(path+'?include_synthetic=true').status_code == 404
    assert client.post(path+'/requery?include_synthetic=true').status_code == 404


def test_synthetic_preview_links_open_actual_original(client, db):
    from urllib.parse import urlsplit
    from tests.test_workspace_process import create, result_data

    pid = new_project(client, 'SYNTH-LINK', synthetic=True)
    trial = fat(client, pid).json()['id']
    execution = create(client, 'results', result_data(pid))['id']
    for kind, ident, target in (
        ('fat_failures', trial, '/api/platform/fat-results'), ('quality_summary', trial, '/api/platform/fat-results'),
        ('process_progress', execution, '/api/workspace/process/results'),
    ):
        row = question(client, pid, kind, include_synthetic=True).json()
        history = client.get(f"{ROOT}/questions/{row['id']}?include_synthetic=true").json()
        for e in (row['evidence'][0], history['evidence'][0]):
            assert e['is_synthetic'] and '가상' in e['label'] and 'include_synthetic=true' in e['href']
            q = urlsplit(e['href']).query.replace('&tab=results', '')
            dest = client.get(target+'?page=1&'+q)
            assert dest.is_success, dest.text
            assert [r['id'] for r in dest.json()['items']] == [ident]


def test_decision_problem_type_filter_and_legacy_default(client):
    pid = new_project(client)
    fid = fat(client, pid).json()['id']
    body = dict(project_id=pid, issue='동일한 문제', options=[dict(label=x, quality_impact='검토', delivery_impact='검토')
                                               for x in ('진행', '보류')], evidence_ids=[dict(kind='fat_result', id=fid)],
                selected_option='보류', rationale='시험 근거')
    for value in ('delivery', 'quality', None):
        r = client.post(ROOT+'/decisions', json=body | ({'problem_type': value} if value else {}))
        assert r.status_code == 201 and r.json()['problem_type'] == (value or 'other')
    filtered = client.get(ROOT+'/decisions', params={'problem_type': 'quality', 'page_size': 1}).json()
    assert filtered['total'] == 1 and filtered['items'][0]['problem_type'] == 'quality'
    assert client.get(ROOT+'/decisions', params={'problem_type': 'unknown'}).status_code == 422


def test_v8_purchase_snapshot_preserves_question_and_requires_fresh_balance(client, db):
    from app.db.workspace_models import Question

    pid = new_project(client)
    old = question(client, pid, 'purchase_delays', include_synthetic=True).json()
    stored = db.get(Question, old['id'])
    stored.answer = {k: v for k, v in stored.answer.items() if k != 'balance_sources_complete'}
    db.flush()
    path = f"{ROOT}/questions/{stored.id}"
    assert client.get(ROOT+'/questions').json()['total'] == 0
    assert client.get(path).status_code == 404
    history = client.get(path+'?include_synthetic=true').json()
    assert history['legacy_incomplete'] and history['metrics'] == [] and history['question'] == old['question']
    new = client.post(path+'/requery?include_synthetic=true').json()
    assert new['balance_sources_complete'] and new['id'] != old['id'] and new['metrics'][0]['value'] == 0


def test_v8_nonpurchase_history_rebuilds_per_source_links_for_original_lookups(client, db):
    from datetime import UTC, datetime
    from urllib.parse import parse_qs, urlsplit

    from app.db.models import FatResult
    from app.db.workspace_models import ProcessResult, Question
    from tests.test_workspace_process import create, result_data

    pid = new_project(client)
    real = fat(client, pid, item_code='REAL').json()['id']
    simulated = fat(client, pid, item_code='SIM').json()['id']
    execution = create(client, 'results', result_data(pid))['id']
    db.get(FatResult, simulated).is_synthetic = True
    db.get(ProcessResult, execution).is_synthetic = True
    now = datetime.now(UTC)
    snapshot = dict(answer='작성 당시의 집계', metrics=[], groups=[], series={}, synthetic_count=1)
    for kind, query_type, ids, endpoint in (
        ('fat_result', 'fat_failures', [real, simulated], '/api/platform/fat-results'),
        ('process_result', 'process_progress', [execution], '/api/workspace/process/results'),
    ):
        # Persist the old JSON shape directly, including its incomplete original URL.
        old_path = '/fat/results' if kind == 'fat_result' else '/process/results'
        old_links = [dict(kind=kind, id=i, project_id=pid, label=f'과거 근거 #{i}',
                          href=f'{old_path}?project_id={pid}&record_id={i}')
                     for i in ids]
        record = Question(project_id=pid, recorded_by='관리자', user_id=-1, area='all', question='저장 질문',
                          mode='structured', query_type=query_type, include_synthetic=True, as_of=now,
                          is_synthetic=True, answer=snapshot | dict(evidence_total=len(ids)), evidence_ids=old_links)
        db.add(record)
        db.flush()
        assert client.get(f'{ROOT}/questions/{record.id}').status_code == 404
        listed = client.get(ROOT+'/questions?include_synthetic=true').json()
        original = next(r for r in listed['items'] if r['id'] == record.id)
        assert original['answer'] == snapshot['answer']
        for index, ident in enumerate(ids):
            page = client.get(f'{ROOT}/questions/{record.id}?include_synthetic=true&page_size=1&page={index+1}').json()
            [link] = page['evidence']
            assert link == original['evidence'][index] and link['is_synthetic'] == (ident != real or kind == 'process_result')
            assert ('가상' in link['label']) == link['is_synthetic']
            dest = urlsplit(link['href'])
            assert dest.path == ('/fat/results' if kind == 'fat_result' else '/process/results')
            params = {k: v[0] for k, v in parse_qs(dest.query).items() if k != 'tab'}
            assert (params.get('include_synthetic') == 'true') == link['is_synthetic']
            opened = client.get(endpoint, params=params | {'page': 1}).json()
            assert [r['id'] for r in opened['items']] == [ident]
        assert db.get(Question, record.id).evidence_ids == old_links
