from datetime import UTC, datetime, timedelta

from app.api.access import get_principal
from app.api.main import app
from app.db.models import Budget, ProjectMember, User
from app.db.workspace_models import MasterCode
from tests.test_platform import fat, new_project
from tests.test_workspace_process import create, plan_data, result_data

BASE = '/api/workspace/analytics/'


def report(client, domain, **params):
    response = client.get(BASE + domain, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def values(data):
    return {m['key']: m['value'] for m in data['metrics']}


def test_missing_denominator_is_not_zero_percent():
    from app.services.workspace.metrics import percentage
    assert percentage(0, 0) is None
    assert percentage(0, 4) == 0
    assert percentage(3, 4) == 75


def test_quality_roots_retests_cutoff_paging_and_scope(client):
    pid, other = new_project(client), new_project(client, 'OTHER')
    trial = fat(client, pid).json()
    for day, outcome in [('11', 'FAIL'), ('12', 'FAIL'), ('13', 'PASS')]:
        trial = fat(client, pid, tested_on='2026-01-' + day, result=outcome,
                    previous_id=trial['id'], action='조치').json()
    fat(client, pid, result='PASS', item_code='B')
    fat(client, other)
    filters = dict(project_id=pid, start='2026-01-10', page_size=1)
    past = report(client, 'quality', end='2026-01-12', **filters)
    assert values(past) == {'first_pass_rate': 50, 'final_pass_rate': 50}
    assert past['rows']['total'] == past['evidence_total'] == 2
    assert past['series']['final_failures'] == [{'label': 'FAT-01', 'value': 1}]
    later = report(client, 'quality', end='2026-01-13', page=2, **filters)
    assert values(later)['final_pass_rate'] == 100
    assert {r['project_id'] for r in later['evidence']} == {pid}
    assert values(report(client, 'quality', start='2026-01-11', project_id=pid))['final_pass_rate'] is None


def test_production_units_delay_and_recorded_hours(client):
    pid = new_project(client)
    plan = create(client, 'plans', plan_data(pid, due_on='2026-01-20'))
    create(client, 'results', result_data(pid, plan_id=plan['id'], hours=0))
    create(client, 'results', result_data(pid, unit='kg', quantity=17, hours=3))
    discarded = create(client, 'results', result_data(pid, hours=20))
    assert client.post(f"/api/workspace/process/results/{discarded['id']}/cancel", json={'version': 1}).is_success
    synth = new_project(client, 'SYNTH', synthetic=True)
    create(client, 'results', result_data(synth, hours=9))
    data = report(client, 'production', end='2026-12-05', page_size=1)
    groups = {g['unit']: g for g in data['groups']}
    assert groups['EA']['progress_percent'] == 20
    assert groups['kg']['planned'] is None and groups['kg']['progress_percent'] is None
    assert values(data)['actual_hours'] == 3 and values(data)['delayed_plans'] == 1
    assert data['evidence_total'] == 3 and len(data['evidence']) == 1
    assert report(client, 'production', include_synthetic=True, page_size=1)['synthetic_count'] == 1


def test_equipment_current_and_history_use_different_clocks(client, db):
    pid = new_project(client)
    for code in ('CNC', 'RESERVED'):
        create(client, 'plans', plan_data(pid, equipment_code=code))
    db.add_all([MasterCode(group='equipment', code=code, label=code) for code in ('CNC', 'GLOBAL')])
    db.flush()
    now = datetime.now(UTC)
    for day, code, state in [(now - timedelta(days=3), 'CNC', 'stopped'), (now - timedelta(minutes=1), 'CNC', 'running'),
                             (now - timedelta(minutes=6), 'RESERVED', 'idle')]:
        assert client.post('/api/workspace/equipment/observations', json=dict(project_id=pid, equipment_code=code,
                           state=state, observed_at=day.isoformat(), source='manual')).is_success
    from app.services.workspace.master import SEOUL
    old = (now - timedelta(days=3)).astimezone(SEOUL).date().isoformat()
    data = report(client, 'equipment', start=old, end=old)
    cards = {r['equipment_code']: r for r in data['equipment']['items']}
    assert len(cards) == data['equipment']['total'] == 3 and cards['GLOBAL']['project_id'] is None
    assert cards['CNC']['current_state'] == 'running' and cards['RESERVED']['current_state'] == 'unknown'
    assert data['rows']['total'] == 1 and data['rows']['items'][0]['state'] == 'stopped'
    assert report(client, 'equipment', project_id=pid)['equipment']['total'] == 2


def test_projects_cost_fields_omitted_and_summary_scope(client, db):
    pid, other = new_project(client), new_project(client, 'OTHER')
    db.add(Budget(project_id=pid, total_cost=74000))
    user = User(username='dashboard-viewer', display_name='조회자', role='viewer', password_hash='unused')
    db.add(user)
    db.flush()
    db.add(ProjectMember(project_id=pid, user_id=user.id))
    db.flush()
    rows = report(client, 'projects')['rows']['items']
    assert next(r for r in rows if r['id'] == pid)['budget_cost'] == 74000
    app.dependency_overrides[get_principal] = lambda: user
    data = report(client, 'projects', page_size=1)
    assert data['rows']['total'] == 1 and data['evidence'][0]['id'] == pid
    assert not {'budget_cost', 'actual_cost'} & data['rows']['items'][0].keys()
    assert client.get(BASE + 'quality', params={'project_id': other}).status_code == 403


def test_period_plan_uses_all_linked_completion_but_only_period_hours(client):
    pid = new_project(client)
    plan = create(client, 'plans', plan_data(pid, due_on='2026-02-15', planned_quantity=1))
    earlier = create(client, 'results', result_data(pid, plan_id=plan['id'], hours=3,
                     started_at='2026-02-01T09:00:00+09:00', ended_at='2026-02-01T12:00:00+09:00'))
    data = report(client, 'production', start='2026-02-15', end='2026-02-16')
    assert values(data) == dict(actual_hours=None, delayed_plans=0)
    assert data['groups'][0]['progress_percent'] == 100
    assert any(r['kind']=='prior_result' and r['id']==earlier['id'] for r in data['rows']['items'])


def test_single_snapshot_when_an_execution_commits_during_analysis(client, db, engine):
    from sqlalchemy import delete, event
    from app.db.models import Project
    from app.db.workspace_models import ProcessResult

    projects, results = Project.__table__, ProcessResult.__table__
    with engine.begin() as writer:
        pid = writer.scalar(projects.insert().values(project_code='DASH-SNAPSHOT', name='스냅샷',
                            customer='검증', industry='자동차').returning(projects.c.id))
    committed = False

    def add_result_after_read(conn, cursor, statement, params, context, executemany):
        nonlocal committed
        if committed or 'process_result' not in statement:
            return
        when = datetime.now(UTC)
        with engine.begin() as writer:
            writer.execute(results.insert().values(project_id=pid, process_code='CUT', quantity=2,
                           unit='EA',hours=4, started_at=when, ended_at=when,recorded_by='담당'))
        committed = True

    reader = db.connection()
    event.listen(reader, 'after_cursor_execute', add_result_after_read)
    try:
        during = report(client,'production',project_id=pid)
        assert committed and during['evidence_total']==0 and during['groups']==[] and values(during)['actual_hours'] is None
        after = report(client,'production',project_id=pid)
        assert after['evidence_total']==1 and after['groups'][0]['completed']==2 and values(after)['actual_hours']==4
    finally:
        event.remove(reader, 'after_cursor_execute', add_result_after_read)
        with engine.begin() as writer:
            writer.execute(delete(results).where(results.c.project_id==pid))
            writer.execute(delete(projects).where(projects.c.id==pid))


def test_shared_analytics_scoped_coverage_and_synthetic_count(client, db):
    pid, hidden, synthetic = new_project(client), new_project(client,'HIDDEN'), new_project(client,'SYN',synthetic=True)
    for project in (pid,hidden,synthetic):
        create(client,'results',result_data(project))
        fat(client,project)
    user = User(username='metric-quality',display_name='품질',role='quality',password_hash='unused')
    db.add(user)
    db.flush()
    db.add_all([ProjectMember(user_id=user.id, project_id=p) for p in (pid,synthetic)])
    db.flush()
    app.dependency_overrides[get_principal] = lambda: user
    for domain in ['process','failures','production','quality','projects']:
        real = report(client,domain)
        assert real['rows']['total']==real['evidence_total']==1
        assert [r['project_id'] for r in real['evidence']]==[pid]
        both = report(client,domain,include_synthetic=True,page_size=1,page=2)
        assert both['rows']['total']==2 and both['synthetic_count']==1
        assert both['evidence'][0]['project_id'] in {pid,synthetic}
        assert client.get(BASE+domain, params={'sort':'unknown'}).status_code==422


def test_quality_all_chains_contribute_beyond_one_hundred_sources(client, db):
    from datetime import date
    from sqlalchemy import insert
    from app.db.models import FatResult

    pid = new_project(client)
    db.execute(insert(FatResult), [
        dict(project_id=pid, item_code='IO', standard='규격', tested_on=date(2025, 11, 10),
             result='FAIL' if n == 0 else 'PASS', recorded_by='검사자') for n in range(101)
    ])
    data = report(client, 'quality', page_size=100, page=2)
    assert data['evidence_total'] == 101 and len(data['evidence']) == 1
    assert values(data)['first_pass_rate'] == 99.01
    assert data['rows']['items'][0]['final_result'] == 'FAIL'


def test_shared_unobserved_equipment_has_no_arbitrary_project_owner(client):
    for code in ['A', 'B']:
        project = new_project(client, code)
        create(client, 'plans', plan_data(project, equipment_code='SHARED'))
    devices = report(client, 'equipment')['equipment']
    assert devices['total'] == 1
    assert devices['items'][0]['project_count'] == 2
    assert devices['items'][0]['project_id'] is None
    assert devices['items'][0]['current_state'] == 'unknown'


def test_execution_cutoff_across_analytics(client, monkeypatch):
    from app.services.workspace import metrics, process_queries
    from app.services.workspace.master import SEOUL

    as_of = datetime(2026, 2, 8, 10, tzinfo=SEOUL)

    class Clock(datetime):
        @classmethod
        def now(cls, tz):
            return as_of.astimezone(tz)

    monkeypatch.setattr(metrics, 'datetime', Clock)
    monkeypatch.setattr(process_queries, 'datetime', Clock)
    pid = new_project(client)
    plan = create(client, 'plans', plan_data(pid, due_on='2026-02-07'))
    future_plan = create(client, 'plans', plan_data(pid, due_on='2026-02-10'))

    def execution(start, end, hours):
        return create(client, 'results', result_data(pid, plan_id=plan['id'], hours=hours,
                      started_at=start, ended_at=end))['id']

    completed = execution('2026-02-07T12:00:00+09:00', '2026-02-07T14:59:59.999999Z', 2)
    midnight = execution('2026-02-07T23:30:00+09:00', '2026-02-07T15:00:00Z', 3)
    now = execution('2026-02-08T09:00:00+09:00', as_of.isoformat(), 1)
    execution('2026-02-08T09:30:00+09:00', '2026-02-08T11:00:00+09:00', 20)
    execution('2026-02-09T09:00:00+09:00', '2026-02-09T11:00:00+09:00', 30)
    for domain in ('production', 'process'):
        for params, expected_hours, expected_ids in [
            ({'end': '2026-02-07'}, 2, {completed}),
            ({}, 6, {completed, midnight, now}),
            ({'end': '2026-02-08'}, 6, {completed, midnight, now}),
            ({'end': '2026-02-11'}, 6, {completed, midnight, now}),
        ]:
            data = report(client, domain, project_id=pid, **params)
            assert values(data)['actual_hours'] == expected_hours
            assert {e['id'] for e in data['evidence'] if e['kind'] == 'process_result'} == expected_ids
            if domain == 'production':
                assert data['groups'][0]['completed'] == len(expected_ids)
                source_plan = next(r for r in data['rows']['items'] if r['kind'] == 'plan' and r['id'] == plan['id'])
                assert source_plan['linked_completed'] == len(expected_ids)
            if not params:
                assert any(e['kind'] == 'work_plan' and e['id'] == future_plan['id'] for e in data['evidence'])


def test_project_date_sort_across_pages(client, db):
    from datetime import date
    from app.db.models import Project

    for code, days in [('A', None), ('B', 10), ('D', 1), ('C', 1)]:
        pid = new_project(client, code)
        project = db.get(Project, pid)
        project.order_date, project.requested_days = date(2025, 1, 1), days
        db.flush()
    ordered = [report(client, 'projects', sort='date', page=page, page_size=1)['rows']['items'][0]['project_code']
               for page in range(1, 5)]
    assert ordered == ['C', 'D', 'B', 'A']


def test_dashboard_process_and_item_filters_select_whole_population(client):
    pid = new_project(client)
    for code, hours in [('CUT', 1), ('ASSEMBLY', 8)]:
        create(client, 'plans', plan_data(pid, process_code=code))
        create(client, 'results', result_data(pid, process_code=code, hours=hours))
    for page in (1, 2):
        data = report(client, 'production', project_id=pid, process_code='CUT', page_size=1, page=page)
        assert values(data)['actual_hours'] == 1
        assert data['evidence_total'] == 2 and 'CUT' in data['evidence'][0]['label']
        assert data['rows']['items'][0]['process_code'] == data['filters']['process_code'] == 'CUT'
        assert data['series']['actual_hours'] == [{'label': f'#{pid} CUT (EA)', 'value': 1}]
    failed = fat(client, pid, item_code='A').json()['id']
    final = fat(client, pid, item_code='A', previous_id=failed, result='PASS', action='확인').json()['id']
    fat(client, pid, item_code='B')
    data = report(client, 'quality', item_code='A', page_size=1)
    assert values(data) == {'first_pass_rate': 0, 'final_pass_rate': 100}
    assert data['series']['final_failures'] == [] and data['evidence_total'] == 1
    assert data['rows']['items'][0]['root_id'] == failed and data['evidence'][0]['id'] == final
    assert data['filters']['item_code'] == 'A'


def test_dashboard_equipment_filters_select_devices_and_their_history(client):
    pid = new_project(client)
    for code, process in [('A', 'CUT'), ('B', 'CUT'), ('C', 'PACK')]:
        create(client, 'plans', plan_data(pid, equipment_code=code, process_code=process))
    now = datetime.now(UTC)
    for code, process, state, age in [('A', 'CUT', 'idle', 20), ('A', 'CUT', 'running', 1),
                                      ('B', 'CUT', 'stopped', 1), ('C', 'PACK', 'running', 1)]:
        response = client.post('/api/workspace/equipment/observations', json=dict(
            project_id=pid, equipment_code=code, process_code=process, state=state,
            observed_at=(now - timedelta(minutes=age)).isoformat(), source='manual'))
        assert response.is_success, response.text
    for params, expected in [({'state': 'running'}, {'A', 'C'}), ({'process_code': 'CUT'}, {'A', 'B'}),
                             ({'equipment_code': 'C'}, {'C'})]:
        data = report(client, 'equipment', **params)
        assert {d['equipment_code'] for d in data['equipment']['items']} == expected
        assert {d['equipment_code'] for d in data['rows']['items']} == expected
    data = report(client, 'equipment', process_code='CUT', state='running', equipment_code='A', page_size=1, page=2)
    assert values(data) == {'equipment_count': 1, 'observations': 2}
    assert data['series']['current_states'] == [{'label': 'running', 'value': 1}]
    assert data['rows']['items'][0]['state'] == 'idle'
    assert data['evidence'][0]['id'] == data['rows']['items'][0]['id']


def test_dashboard_project_customer_status_and_delivery_risk(client, db):
    from datetime import date
    from app.db.models import Project, Settlement

    ids = {}
    for code, customer, status, days in [('LATE', '가', 'active', 5), ('DELIVERED', '가', 'done', 5),
                                         ('OPEN', '나', 'active', 20), ('MISSING', '가', 'done', None)]:
        pid = ids[code] = new_project(client, code)
        project = db.get(Project, pid)
        project.customer, project.status = customer, status
        project.order_date, project.requested_days = date(2026, 1, 1), days
    db.add(Settlement(project_id=ids['DELIVERED'], delivered_date=date(2026, 1, 6), actual_cost=1))
    db.flush()
    for params, codes in [({'customer': '나'}, ['OPEN']), ({'status': 'done'}, ['DELIVERED', 'MISSING']),
                          ({'risk': 'unknown'}, ['MISSING']), ({'risk': 'on_time'}, ['DELIVERED', 'OPEN']),
                          ({'customer': '가', 'status': 'active', 'risk': 'overdue'}, ['LATE'])]:
        data = report(client, 'projects', end='2026-01-10', page_size=1, **params)
        assert values(data)['projects'] == data['evidence_total'] == len(codes)
        assert sum(point['value'] for point in data['series']['project_status']) == len(codes)
        for page, code in enumerate(codes, 1):
            part = report(client, 'projects', end='2026-01-10', page=page, page_size=1, **params)
            assert part['rows']['items'][0]['project_code'] == code and part['evidence'][0]['id'] == ids[code]
