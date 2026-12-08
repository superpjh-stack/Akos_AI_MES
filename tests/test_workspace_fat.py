from datetime import UTC, datetime, timedelta

from tests.test_platform import fat, new_project

BASE = '/api/workspace'
OBS = BASE + '/equipment/observations'
ALARMS = BASE + '/fat/alarms'
CHECKS = BASE + '/fat/prechecks'
QUALITY = BASE + '/master/quality'
STAMP = '2025-01-02T00:30:00+09:00'


def equipment(client, pid, code='CNC-01'):
    r = client.post(BASE + '/process/plans', json=dict(project_id=pid, process_code='CUT',
        equipment_code=code, planned_quantity=1, planned_hours=1, unit='EA', due_on='2025-01-02'))
    assert r.status_code == 201, r.text


def alarm(pid, **extra):
    return dict(project_id=pid, equipment_code='CNC-01', code='IO-01', severity='warning',
                source='manual', event_key='evt-1', occurred_at=STAMP) | extra


def test_equipment_scope_age_and_seoul_days(client):
    pid = new_project(client)
    other = new_project(client, 'OTHER')
    equipment(client, pid)
    obs = dict(project_id=pid, equipment_code='CNC-01', process_code='CUT', state='running',
               source='manual', observed_at=STAMP, work_hours=0)
    assert client.post(OBS, json=obs | {'project_id': other}).status_code == 403
    assert client.post(OBS, json=obs | {'observed_at': '2099-01-01T00:00:00Z'}).status_code == 422
    assert client.post(OBS, json=obs | {'observed_at': '2025-01-01T00:00:00'}).status_code == 422
    assert client.post(OBS, json=obs).status_code == 201
    row = client.get(OBS, params={'start':'2025-01-02', 'end':'2025-01-02'}).json()['items'][0]
    assert row['stale'] and row['work_hours'] == 0 and row['recorded_by']
    now = datetime.now(UTC) - timedelta(minutes=1)
    assert client.post(OBS, json=obs | {'observed_at': now.isoformat()}).json()['stale'] is False


def test_alarm_atomic_csv_and_duplicates(client):
    pid = new_project(client)
    equipment(client, pid)
    assert client.post(ALARMS, json=alarm(pid, cleared_at='2024-01-01T00:00:00Z')).status_code == 422
    assert client.post(ALARMS, json=alarm(pid)).status_code == 201
    assert client.post(ALARMS, json=alarm(pid)).status_code == 409
    header = 'equipment_code,code,severity,event_key,occurred_at,cleared_at\n'
    good = f'CNC-01,IO-01,warning,csv-1,{STAMP},\n'
    bad = 'CNC-01,IO-02,invalid,csv-2,tomorrow,\n'
    def upload(content):
        return client.post(ALARMS + '/import', data={'project_id': pid}, files={'file': ('log.csv', content)})
    response = upload(header + good + bad)
    assert response.status_code == 422 and '3행' in response.text
    assert client.get(ALARMS).json()['total'] == 1
    assert upload(header + good).status_code == 201
    assert upload(header + good).status_code == 409
    assert upload(header + good * 10001).status_code == 422
    assert upload(b'x' * (5 * 1024 * 1024 + 1)).status_code == 413
    assert upload(b'\xff').status_code == 422
    assert client.get(ALARMS).json()['total'] == 2


def test_precheck_candidates_and_pinned_evidence(client):
    pid, other = new_project(client), new_project(client, 'OTHER')
    failed = fat(client, pid).json()
    foreign = fat(client, other).json()
    quality = dict(code='FAT-01', name='간섭 확인', valid_from='2020-01-01', judgment_type='visual')
    first = client.post(QUALITY, json=quality).json()
    def save(standard_id, **extra):
        data = dict(project_id=pid, source_fat_id=failed['id'], standard_revision_id=standard_id,
                    item='FAT-01', assignee='담당', note='확인 필요')
        return client.post(CHECKS, json=data | extra)
    assert save(first['id'], source_fat_id=foreign['id']).status_code == 403
    row = save(first['id']).json()
    assert row['source_fat_id'] == failed['id']
    second = client.put(f"{QUALITY}/{first['id']}", json=quality | {'version':first['version']}).json()
    client.put(f"{QUALITY}/{second['id']}", json=quality | {'version':second['version'], 'valid_from':'2099-01-01'})
    assert save(first['id']).status_code == 422
    page = client.get(CHECKS + '/candidates', params={'project_id':pid}).json()
    assert [(c['source_fat_id'], c['standard_revision_id']) for c in page['items']] == [(failed['id'], second['id'])]
    updated = client.put(f"{CHECKS}/{row['id']}", json=dict(status='done', version=1, assignee='검사자', note='확인')).json()
    assert updated['checked_at'] and updated['standard_revision_id'] == first['id']
    open_row = save(second['id']).json()
    page = client.get(CHECKS, params={'project_id': pid, 'page_size': 1}).json()
    assert page['total'] == 2 and page['summary'] == {'open': 1, 'done': 1}
    assert page['items'][0]['id'] == open_row['id']
    filtered = client.get(CHECKS, params={'project_id': pid, 'check_status': 'done'}).json()
    assert filtered['total'] == 1 and filtered['summary'] == {'open': 1, 'done': 1}
    assert filtered['items'][0]['id'] == row['id']
    assigned = client.get(CHECKS, params={'project_id': pid, 'assignee': '검사'}).json()
    assert assigned['total'] == 1 and assigned['summary'] == {'open': 0, 'done': 1}

    assert client.put(f"{CHECKS}/{row['id']}", json=dict(status='open', version=1, assignee='A')).status_code == 409


def test_fat_analysis_roles_and_synthetic(client, db):
    from app.api.access import get_principal
    from app.api.main import app
    from app.db.models import ProjectMember, User
    pid, other = new_project(client), new_project(client, 'OTHER')
    syn = new_project(client, 'SYN', synthetic=True)
    failed = fat(client, pid).json()
    fat(client, pid, previous_id=failed['id'], action='간격 조정')
    fat(client, other)
    fat(client, syn)
    url = BASE + '/fat/failures'
    assert client.get(url).json()['failure_count'] == 3
    assert client.get(url, params={'include_synthetic':True}).json()['failure_count'] == 4
    viewer = User(username='fat-viewer', display_name='조회', password_hash='unused', role='viewer')
    db.add(viewer)
    db.flush()
    db.add(ProjectMember(user_id=viewer.id, project_id=pid))
    db.flush()
    app.dependency_overrides[get_principal] = lambda: viewer
    response = client.get(url, params={'page_size':1}).json()
    assert response['failure_count'] == 2 and response['history']['total'] == 2
    assert response['groups'][0]['repeat_projects'] == 1
    assert client.get(OBS, params={'project_id':other}).status_code == 403
    assert client.post(ALARMS, json=alarm(pid)).status_code == 403
    assert client.post(CHECKS, json={}).status_code == 403


def test_reference_scope_and_grouped_latest_observations(client):
    pid, other = new_project(client), new_project(client, 'OTHER')
    equipment(client, other, 'CNC-OUTSIDE')
    for code in ['CNC-A', 'CNC-B']:
        equipment(client, pid, code)
    path = BASE + '/equipment/references/equipment'
    filters = dict(project_id=pid, search='CNC', page_size=1)
    first = client.get(path, params=filters).json()
    second = client.get(path, params=filters | {'page':2}).json()
    assert first['total'] == second['total'] == 2
    assert [x['id'] for x in first['items'] + second['items']] == ['CNC-A', 'CNC-B']
    projects = client.get(BASE + '/fat/references/projects', params={'search':'OTHER'}).json()
    assert [c['id'] for c in projects['items']] == [other]
    for code, time in [('CNC-A', '01:00'), ('CNC-B', '02:00'), ('CNC-A', '03:00')]:
        assert client.post(OBS, json=dict(project_id=pid, equipment_code=code, state='stopped',
                            observed_at=f'2025-01-01T{time}:00Z')).status_code == 201
    latest = client.get(OBS, params={'latest_only':True, 'page_size':1}).json()
    assert latest['total'] == 2 and latest['items'][0]['equipment_code'] == 'CNC-A'
    assert client.get(OBS).json()['total'] == 3


def test_product_specific_candidates_and_fat_retest_history(client):
    pid = new_project(client)
    q = client.post(QUALITY, json=dict(code='FAT-01', name='치수', valid_from='2020-01-01',
                                      product_code='A', lower=0, upper=2, unit='mm')).json()
    a = fat(client, pid, product_code='A').json()
    b = fat(client, pid, product_code='B').json()
    fat(client, pid)
    chain = fat(client, pid, previous_id=a['id'], result='PASS', action='조정').json()
    assert chain['product_code'] == 'A'
    assert fat(client, pid, previous_id=b['id'], product_code='A', action='조정').status_code == 400
    candidates = client.get(CHECKS + '/candidates').json()['items']
    assert [(c['source_fat_id'], c['standard_revision_id'], c['lower']) for c in candidates] == [(a['id'], q['id'], 0)]
    checks = dict(project_id=pid, source_fat_id=a['id'], standard_revision_id=q['id'], item='FAT-01', assignee='담당')
    assert client.post(CHECKS, json=checks | {'source_fat_id':b['id']}).status_code == 422
    assert client.post(CHECKS, json=checks | {'source_fat_id':chain['id']}).status_code == 422
    assert client.post(CHECKS, json=checks).status_code == 201
    assert client.post(CHECKS, json=checks).status_code == 409
    assert client.get(CHECKS + '/candidates').json()['total'] == 0
    path = '/api/platform/fat-results'
    assert isinstance(client.get(path).json(), list)
    page = client.get(path, params={'page':1,'page_size':1,'latest_only':True}).json()
    assert page['total'] == 3 and page['items'][0]['retest_count'] == 1
    page = client.get(path, params={'page':1,'record_id':a['id'],'latest_only':False}).json()
    assert page['total'] == 1 and page['items'][0]['is_latest'] is False


def test_synthetic_reset_preserves_real_checklist_and_events(client, db):
    from sqlalchemy import select
    from app.db.workspace_models import AlarmEvent, EquipmentObservation, FatPrecheck
    from app.synth.generate import load_synthetic
    real, virtual = new_project(client), new_project(client, 'VIRTUAL', synthetic=True)
    standard = client.post(QUALITY, json=dict(code='FAT-01', name='점검', valid_from='2020-01-01')).json()
    for pid in (real, virtual):
        equipment(client, pid)
        assert client.post(ALARMS, json=alarm(pid)).status_code == 201
        assert client.post(OBS, json=dict(project_id=pid, equipment_code='CNC-01', state='running',
                                         observed_at=STAMP)).status_code == 201
        failed = fat(client, pid).json()
        check = dict(project_id=pid, source_fat_id=failed['id'], standard_revision_id=standard['id'],
                     item='FAT-01', assignee='담당')
        assert client.post(CHECKS, json=check).status_code == 201
    for path in (CHECKS, ALARMS, OBS):
        assert client.get(path).json()['total'] == 1
        assert client.get(path, params={'include_synthetic':True}).json()['total'] == 2
    assert load_synthetic(db, replace=True, count=1) == 1
    for model in (AlarmEvent, EquipmentObservation, FatPrecheck):
        assert list(db.scalars(select(model.project_id))) == [real]


def test_quality_can_record_fat_but_cannot_write_process(client, db):
    from app.api.access import get_principal
    from app.api.main import app
    from app.db.models import ProjectMember, User
    pid, other = new_project(client), new_project(client, 'OUTSIDE')
    equipment(client, pid)
    equipment(client, other, 'OTHER-MILL')
    f = fat(client, other).json()
    quality = User(username='quality-check', display_name='품질', password_hash='unused', role='quality')
    db.add(quality)
    db.flush()
    db.add(ProjectMember(user_id=quality.id, project_id=pid))
    db.flush()
    app.dependency_overrides[get_principal] = lambda: quality
    assert client.post(ALARMS, json=alarm(pid)).status_code == 201
    assert client.post(OBS, json=dict(project_id=pid, equipment_code='CNC-01', state='running',
                                      observed_at=STAMP)).status_code == 403
    assert client.get(BASE + '/fat/references/projects').json()['total'] == 1
    assert client.get(BASE + '/fat/references/equipment', params={'project_id':other}).status_code == 403
    assert client.get(CHECKS + '/candidates', params={'project_id':other}).status_code == 403
    assert client.post(CHECKS, json=dict(project_id=pid, source_fat_id=f['id'], standard_revision_id=1,
                                         item='FAT-01', assignee='A')).status_code == 403


def test_first_failed_trial_commits_during_analysis(client, db, engine):
    from datetime import date
    from sqlalchemy import delete, event
    from app.db.models import FatResult, Project

    projects, tests = Project.__table__, FatResult.__table__
    with engine.begin() as writer:
        pid = writer.scalar(projects.insert().values(project_code='FAT-SNAPSHOT', name='스냅샷 검증',
                            customer='검증', industry='자동차').returning(projects.c.id))

    committed = False
    def commit_first_failure(conn, cursor, statement, params, context, executemany):
        nonlocal committed
        if committed or 'fat_result' not in statement or 'FAIL' not in params.values():
            return
        with engine.begin() as writer:
            writer.execute(tests.insert().values(project_id=pid, item_code='IO', standard='간섭 없음',
                           tested_on=date(2026, 1, 1), result='FAIL', issue='간섭', action='조정', recorded_by='검사자'))
        committed = True

    reader = db.connection()
    event.listen(reader, 'after_cursor_execute', commit_first_failure)
    try:
        path = BASE + '/fat/failures'
        during = client.get(path, params={'project_id':pid}).json()
        assert committed
        assert during == dict(failure_count=0, test_count=0, groups=[], actions={},
                              history=dict(items=[], total=0, page=1, page_size=25))
        after = client.get(path, params={'project_id':pid}).json()
        assert after['test_count'] == after['failure_count'] == after['history']['total'] == 1
        assert len(after['history']['items']) == 1 and after['actions'] == {'조정':1}
        assert after['groups'] == [dict(item='IO', count=1, repeat_projects=0, cumulative_percent=100)]
    finally:
        event.remove(reader, 'after_cursor_execute', commit_first_failure)
        with engine.begin() as writer:
            writer.execute(delete(tests).where(tests.c.project_id == pid))
            writer.execute(delete(projects).where(projects.c.id == pid))


def test_paged_results_validate_sort_while_legacy_list_stays_compatible(client):
    path = '/api/platform/fat-results'
    assert client.get(path, params={'page':1, 'sort':'unregistered'}).status_code == 422
    assert client.get(path, params={'page':1, 'sort':'date'}).json()['total'] == 0
    assert client.get(path, params={'sort':'unused-legacy-parameter'}).json() == []


def test_alarm_summary_and_rankings_cover_full_query_and_clearance_filter(client):
    pid, other, synthetic = new_project(client), new_project(client, 'ALARM-OTHER'), new_project(client, 'ALARM-SYN', True)
    for project_id in (pid, other, synthetic):
        equipment(client, project_id)
    equipment(client, pid, 'CNC-02')
    rows = [alarm(pid, event_key='a', severity='critical'),
            alarm(pid, event_key='b', severity='critical', equipment_code='CNC-02', cleared_at=STAMP),
            alarm(pid, event_key='c', code='IO-02', severity='info'),
            alarm(other, event_key='d'), alarm(synthetic, event_key='e')]
    for row in rows:
        response = client.post(ALARMS, json=row)
        assert response.status_code == 201, response.text
    query = {'project_id': pid, 'page_size': 1}
    page = client.get(ALARMS, params=query).json()
    assert len(page['items']) == 1
    assert page['summary'] == {'total': 3, 'critical': 2, 'missing_clearance': 2}
    assert page['by_code'] == [{'label': 'IO-01', 'count': 2}, {'label': 'IO-02', 'count': 1}]
    assert page['by_equipment'] == [{'label': 'CNC-01', 'count': 2}, {'label': 'CNC-02', 'count': 1}]
    assert client.get(ALARMS, params=query | {'page': 2}).json()['summary'] == page['summary']
    missing = client.get(ALARMS, params=query | {'clearance': 'missing'}).json()
    assert missing['summary'] == {'total': 2, 'critical': 1, 'missing_clearance': 2}
    cleared = client.get(ALARMS, params=query | {'clearance': 'cleared'}).json()
    assert cleared['items'][0]['duration_seconds'] == 0
    assert client.get(ALARMS).json()['summary']['total'] == 4
    assert client.get(ALARMS, params={'include_synthetic': True}).json()['summary']['total'] == 5
    assert client.get(ALARMS, params=query | {'start': '2025-01-03'}).json()['summary']['total'] == 0


def test_observation_summary_and_state_filter_use_latest_before_pagination(client):
    pid = new_project(client)
    for code in ['CNC-A', 'CNC-B']:
        equipment(client, pid, code)
    now = datetime.now(UTC)
    def observe(code, state, age):
        response = client.post(OBS, json=dict(project_id=pid, equipment_code=code,
            state=state, source='manual', observed_at=(now-timedelta(minutes=age)).isoformat()))
        assert response.status_code == 201
    observe('CNC-A', 'stopped', 2000)
    observe('CNC-A', 'running', 1)
    observe('CNC-B', 'stopped', 2000)
    filters = dict(project_id=pid, latest_only=True, page_size=1)
    page = client.get(OBS, params=filters).json()
    assert page['summary'] == {'total': 2, 'equipment': 2, 'stopped': 1, 'stale': 1}
    assert len(page['items']) == 1 and page['as_of']
    stopped = client.get(OBS, params=filters | {'observation_state':'stopped'}).json()
    assert stopped['total'] == 1 and stopped['items'][0]['equipment_code'] == 'CNC-B'
    assert stopped['summary'] == page['summary']
    stale = client.get(OBS, params=filters | {'freshness':'stale'}).json()
    assert stale['total'] == 1 and stale['items'][0]['equipment_code'] == 'CNC-B'
    history = client.get(OBS, params=filters | {'latest_only':False}).json()
    assert history['summary'] == {'total': 3, 'equipment': 2, 'stopped': 2, 'stale': 2}
