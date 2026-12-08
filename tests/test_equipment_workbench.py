from datetime import UTC, datetime, timedelta
from app.api.access import get_principal
from app.api.main import app
from app.db.models import User, ProjectMember
from app.db.workspace_models import MasterCode
from tests.test_platform import new_project
from tests.test_workspace_fat import equipment, OBS
from tests.test_workspace_metrics import report


def test_equipment_priority_current_vs_history_and_save(client, db):
    pid = new_project(client)
    for code in ['STOP', 'OLD', 'RUN', 'NONE']:
        equipment(client, pid, code)
    db.add(MasterCode(group='equipment', code='STOP', label='절단기')); db.flush()
    now = datetime.now(UTC)
    for code, status, time in [('STOP','stopped', now-timedelta(minutes=1)), ('OLD','running', now-timedelta(days=2)), ('RUN','running', now-timedelta(minutes=1))]:
        assert client.post(OBS, json=dict(project_id=pid,equipment_code=code,state=status,source='manual',observed_at=time.isoformat(),work_hours=0)).status_code == 201
    filters = dict(project_id=pid, end='2020-01-01', page_size=1)
    data = report(client, 'equipment/workbench', **filters)
    assert data['summary'] == dict(stopped=1, unknown=2, running=1, idle=0)
    assert data['equipment']['items'][0]['equipment_code'] == 'STOP'
    assert data['equipment']['items'][0]['equipment_name'] == '절단기'
    assert data['rows']['total'] == 0
    unknown = report(client, 'equipment/workbench', state='unknown', **filters)
    assert unknown['equipment']['total'] == 2 and unknown['summary'] == data['summary']
    assert unknown['equipment']['items'][0]['equipment_code'] == 'NONE'
    detail = report(client, 'equipment/workbench', project_id=pid, equipment_code='OLD')
    assert detail['equipment']['items'][0]['current_state'] == 'unknown'
    assert detail['rows']['items'][0]['state'] == 'running'
    assert detail['rows']['items'][0]['work_hours'] == 0
    assert detail['rows']['items'][0]['project_name'] == '자동화 설비'
    assert client.post(OBS, json=dict(project_id=pid,equipment_code='OLD',state='idle',source='manual',observed_at=now.isoformat())).status_code == 201
    updated = report(client, 'equipment/workbench', project_id=pid, equipment_code='OLD')
    assert updated['summary']['idle'] == 1 and updated['equipment']['items'][0]['current_state'] == 'idle'
    assert report(client, 'equipment/workbench', equipment_page=2, **filters)['equipment']['items'][0]['equipment_code'] == 'NONE'


def test_equipment_scope_synthetic_and_readonly(client, db):
    pid, other = new_project(client), new_project(client, 'OTHER')
    synth = new_project(client,'SYNTH',synthetic=True)
    for project, code in [(pid,'MINE'), (other,'PRIVATE'), (synth,'SYNTH')]:
        equipment(client, project, code)
    assert report(client,'equipment/workbench')['equipment']['total'] == 2
    assert report(client,'equipment/workbench',include_synthetic=True)['equipment']['total'] == 3
    user = User(username='equipment-viewer',display_name='조회자',role='viewer',password_hash='unused')
    db.add(user); db.flush(); db.add(ProjectMember(project_id=pid,user_id=user.id)); db.flush()
    app.dependency_overrides[get_principal] = lambda: user
    data = report(client,'equipment/workbench',include_synthetic=True)
    assert [r['equipment_code'] for r in data['equipment']['items']] == ['MINE']
    assert report(client,'equipment/workbench',equipment_code='PRIVATE')['equipment']['total'] == 0
    assert client.get('/api/workspace/analytics/equipment/workbench',params={'project_id':other}).status_code == 403
    assert client.post(OBS,json=dict(project_id=pid,equipment_code='MINE',state='running',source='manual',observed_at=datetime.now(UTC).isoformat())).status_code == 403
