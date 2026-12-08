from app.api.access import get_principal
from app.api.main import app
from app.db.models import ProjectMember, User
from tests.test_platform import fat, new_project
from tests.test_workspace_metrics import report, values


def test_quality_queue_history_cutoff_and_retest_refresh(client):
    pid = new_project(client)
    first = fat(client, pid).json()
    second = fat(client, pid, previous_id=first['id'], tested_on='2026-01-11', action='보정').json()
    fat(client, pid, item_code='OK', result='PASS')
    data = report(client, 'quality/workbench', project_id=pid, end='2026-01-11', page_size=1)
    assert data['summary'] == dict(total=2, failed=1, passed=1)
    assert data['rows']['total'] == 1
    task = data['rows']['items'][0]
    assert task['project_name'] and task['action'] == '보정'
    assert [r['id'] for r in task['history']] == [first['id'], second['id']]
    assert task['history'][-1]['is_latest']
    assert values(data)['final_pass_rate'] == 50
    passed = report(client, 'quality/workbench', result='PASS', project_id=pid)
    assert passed['rows']['total'] == 1 and passed['summary'] == data['summary']
    fat(client, pid, previous_id=second['id'], tested_on='2026-01-12', result='PASS', action='재검증')
    past = report(client, 'quality/workbench', end='2026-01-11', project_id=pid)
    assert past['summary']['failed'] == 1
    assert not past['rows']['items'][0]['history'][-1]['is_latest']
    latest = report(client, 'quality/workbench', project_id=pid)
    assert latest['rows']['total'] == 0 and latest['summary']['failed'] == 0
    assert values(latest)['final_pass_rate'] == 100
    empty = report(client, 'quality/workbench', start='2026-02-01', project_id=pid)
    assert empty['summary']['total'] == 0 and values(empty)['final_pass_rate'] is None


def test_quality_workbench_scope_synthetic_filter_and_validation(client, db):
    pid, other = new_project(client), new_project(client, 'PRIVATE')
    fat(client, pid)
    fat(client, other)
    synth = new_project(client, 'SYNTHETIC', synthetic=True)
    fat(client, synth)
    assert report(client, 'quality/workbench')['summary']['total'] == 2
    assert report(client, 'quality/workbench', include_synthetic=True)['summary']['total'] == 3
    user = User(username='quality-reader', display_name='조회자', role='viewer', password_hash='unused')
    db.add(user); db.flush()
    db.add(ProjectMember(project_id=pid, user_id=user.id)); db.flush()
    app.dependency_overrides[get_principal] = lambda: user
    data = report(client, 'quality/workbench', include_synthetic=True)
    assert data['summary']['total'] == 1
    assert {h['project_id'] for t in data['rows']['items'] for h in t['history']} == {pid}
    assert client.get('/api/workspace/analytics/quality/workbench', params={'project_id': other}).status_code == 403
    assert report(client, 'quality/workbench', item_code='NO-MATCH')['summary']['total'] == 0
    assert client.get('/api/workspace/analytics/quality/workbench?result=invalid').status_code == 422
