from datetime import date
from app.api.access import get_principal
from app.api.main import app
from app.db.models import Budget, Project, ProjectMember, User
from tests.test_platform import new_project, fat
from tests.test_workspace_metrics import report
from tests.test_workspace_process import create, plan_data


def test_project_priorities_summary_filters_progress_and_paging(client, db):
    late, unknown, future = [new_project(client, code) for code in ['LATE','UNKNOWN','FUTURE']]
    for pid, days in [(late,1),(future,100)]:
        p = db.get(Project,pid); p.order_date=date(2026,1,1); p.requested_days=days; p.status='active'
    db.get(Project,unknown).status='done'; db.flush()
    create(client,'plans',plan_data(late, due_on='2026-01-15'))
    fat(client, late)
    data = report(client,'projects/workbench',end='2026-01-20',page_size=1)
    assert data['summary'] == dict(active=2,done=1,overdue=1,unknown=1)
    assert data['rows']['items'][0]['id'] == late and data['rows']['total']==3
    assert data['rows']['items'][0]['progress'][0]['progress_percent'] == 0
    assert data['rows']['items'][0]['final_pass_rate'] == 0
    second = report(client,'projects/workbench',end='2026-01-20',page_size=1,page=2)
    assert second['rows']['items'][0]['id']==unknown
    filtered = report(client,'projects/workbench',end='2026-01-20',status='done',risk='unknown')
    assert filtered['rows']['total']==1 and filtered['summary']==data['summary']
    assert report(client,'projects/workbench',customer='MISSING')['summary']['active']==0
    future_period = report(client,'projects/workbench',start='2026-02-01',project_id=late)
    assert future_period['rows']['items'][0]['chains']==0
    assert future_period['rows']['items'][0]['final_pass_rate'] is None


def test_project_scope_cost_omission_and_synthetic(client, db):
    pid, other, synthetic = new_project(client),new_project(client,'OTHER'),new_project(client,'SYNTH',synthetic=True)
    db.add(Budget(project_id=pid,total_cost=0)); db.flush()
    data = report(client,'projects/workbench',project_id=pid)
    assert data['rows']['items'][0]['budget_cost']==0
    assert report(client,'projects/workbench')['rows']['total']==2
    assert report(client,'projects/workbench',include_synthetic=True)['rows']['total']==3
    user = User(username='project-reader',display_name='조회자',role='viewer',password_hash='unused')
    db.add(user); db.flush(); db.add(ProjectMember(project_id=pid,user_id=user.id)); db.flush()
    app.dependency_overrides[get_principal] = lambda:user
    data = report(client,'projects/workbench',include_synthetic=True)
    assert data['rows']['total']==1
    assert 'budget_cost' not in data['rows']['items'][0]
    assert 'actual_cost' not in data['rows']['items'][0]
    assert client.get('/api/workspace/analytics/projects/workbench',params={'project_id':other}).status_code==403
