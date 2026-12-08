from app.api.access import get_principal
from app.api.main import app
from app.db.models import ProjectMember, User
from tests.test_platform import new_project
from tests.test_workspace_process import create, plan_data, result_data

URL='/api/workspace/analytics/production/workbench'


def test_backlog_survives_period_and_progress_updates_after_entry(client):
    pid=new_project(client)
    overdue=create(client,'plans',plan_data(pid,due_on='2026-01-01',operator='김담당'))
    due=create(client,'plans',plan_data(pid,due_on='2026-01-10'))
    create(client,'plans',plan_data(pid,due_on='2026-01-10',approved=False))
    create(client,'results',result_data(pid,plan_id=overdue['id'],quantity=2,hours=1,
      started_at='2026-01-02T09:00:00+09:00',ended_at='2026-01-02T10:00:00+09:00'))
    params=dict(start='2026-01-10',end='2026-01-10',task_id=overdue['id'],page_size=1)
    response=client.get(URL,params=params)
    assert response.status_code==200,response.text
    data=response.json()
    assert data['summary']['overdue']==1 and data['summary']['due']==1
    assert data['tasks']['total']==2 and len(data['tasks']['items'])==1
    assert data['tasks']['items'][0]['id']==overdue['id']
    assert data['selected_task']['remaining']==3 and data['selected_task']['late_days']==9
    assert data['selected_task']['operator']=='김담당'
    assert data['summary']['recorded_results']==0 and data['summary']['actual_hours'] is None
    assert data['linked_total']==1 and data['linked_activity'][0]['quantity']==2
    assert data['groups'][0]['progress_percent']==0
    create(client,'results',result_data(pid,plan_id=overdue['id'],quantity=3,hours=0,
      started_at='2026-01-10T09:00:00+09:00',ended_at='2026-01-10T10:00:00+09:00'))
    data=client.get(URL,params=params).json()
    assert data['summary']['overdue']==0 and data['selected_task']['status']=='complete'
    assert data['selected_task']['remaining']==0 and data['linked_total']==2
    assert data['summary']['actual_hours']==0 and data['activity']['total']==1
    assert data['tasks']['items'][0]['id']==due['id']
    linked=client.get('/api/workspace/process/results',params={'project_id':pid,'plan_id':overdue['id']}).json()
    assert linked['total']==2 and all(r['plan_id']==overdue['id'] for r in linked['items'])


def test_workbench_scope_synthetic_filters_and_no_cross_unit_progress(client,db):
    pid,other,synth=new_project(client),new_project(client,'OTHER'),new_project(client,'SYNTH',synthetic=True)
    task=create(client,'plans',plan_data(pid))
    other_task=create(client,'plans',plan_data(other))
    create(client,'plans',plan_data(synth))
    create(client,'results',result_data(pid,unit='kg',quantity=8,hours=2))
    user=User(username='production-reader',display_name='조회',role='viewer',password_hash='unused')
    db.add(user);db.flush();db.add(ProjectMember(project_id=pid,user_id=user.id));db.flush()
    app.dependency_overrides[get_principal]=lambda:user
    response=client.get(URL,params={'task_id':other_task['id'],'end':'2026-12-05'})
    assert response.status_code==200,response.text
    data=response.json()
    assert data['selected_task'] is None and data['tasks']['total']==1
    assert data['tasks']['items'][0]['id']==task['id']
    assert {g['unit'] for g in data['groups']}=={'kg','EA'}
    assert next(g for g in data['groups'] if g['unit']=='kg')['progress_percent'] is None
    assert client.get(URL,params={'project_id':other}).status_code==403
    assert client.post('/api/workspace/process/results',json=result_data(pid)).status_code==403
    assert client.get(URL,params={'process_code':'missing'}).json()['tasks']['total']==0
    assert client.get(URL,params={'task_status':'notvalid'}).status_code==422
