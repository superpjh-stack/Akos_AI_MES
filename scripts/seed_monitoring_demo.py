"""Add 100 synthetic observations to the process demo project, once.
Run: .venv/bin/python -m scripts.seed_monitoring_demo
"""
import json
from datetime import datetime, UTC, timedelta
from sqlalchemy import select, func
from sqlalchemy.orm import Session
from app.db.models import Project, User, OperationAudit
from app.db.workspace_models import EquipmentObservation
from app.db.session import make_engine
from app.api.workspace.fat_contracts import ObservationIn, FatFilters
from app.services.workspace.fat import add_event, event_list, valid_equipment
from app.services.workspace.settings import setting_values

CODE = 'SAMPLE-PROCESS-100'
ACTOR = '샘플 설비 관측 생성'


def main():
    engine = make_engine()
    if engine.url.host not in ('localhost', '127.0.0.1', None):
        raise RuntimeError('Local development database only.')
    with Session(engine) as db, db.begin():
        project = db.scalar(select(Project).where(Project.project_code == CODE).with_for_update())
        if project is None or not project.is_synthetic:
            raise RuntimeError('Run seed_process_demo first; a synthetic process project is required.')
        db.info['principal'] = User(username='sample-monitoring-admin', display_name=ACTOR, role='admin')
        db.info['allowed_projects'] = None
        count = db.scalar(select(func.count()).select_from(EquipmentObservation).where(
            EquipmentObservation.project_id == project.id, EquipmentObservation.recorded_by == f'{ACTOR} (sample-monitoring-admin)'))
        equipment = [f'SAMPLE-PROC-EQ-{i+1:02}' for i in range(8)]
        assert valid_equipment(db, project, equipment) == set(equipment)
        created = count == 0
        if created:
            now = datetime.now(UTC)
            threshold = setting_values(db)['equipment_stale_minutes']
            for i in range(100):
                eq, cycle = i % 8, i // 8
                # Four latest observations are recent; four already exceed the configured threshold.
                age = timedelta(seconds=10+eq) if eq < 4 else timedelta(minutes=threshold+30+eq)
                age += timedelta(minutes=(threshold+60)*cycle)
                add_event(db, ObservationIn(project_id=project.id, equipment_code=equipment[eq],
                    process_code=['SAMPLE-절단', 'SAMPLE-가공', 'SAMPLE-조립', 'SAMPLE-전장', 'SAMPLE-검사'][i % 5],
                    observed_at=now-age, state=['running', 'idle', 'stopped', 'unknown'][(eq+cycle) % 4],
                    work_hours=None if i % 5 == 0 else 0 if i % 5 == 1 else 1.5+i % 3,
                    source='manual'), EquipmentObservation)
            db.add(OperationAudit(project_id=project.id, actor=ACTOR, action='sample.monitoring.created',
                entity_id=project.id, details={'synthetic': True, 'observations': 100, 'equipment': 8}))
            db.flush()
        else:
            assert count == 100, 'Incomplete sample batch; preserve records and investigate.'
        filters = dict(project_id=project.id, include_synthetic=True, page_size=100)
        history = event_list(db, FatFilters(**filters), EquipmentObservation)
        latest = event_list(db, FatFilters(**filters, latest_only=True), EquipmentObservation)
        assert history['total'] >= 100 and latest['total'] == 8
        assert all(r['is_synthetic'] for r in history['items'])
        assert event_list(db, FatFilters(project_id=project.id), EquipmentObservation)['total'] == 0
        if created:
            assert history['total'] == 100
            assert latest['summary']['stopped'] == 2 and latest['summary']['stale'] == 4
            assert any(r['work_hours'] == 0 for r in latest['items'])
            assert any(r['work_hours'] is None for r in latest['items'])
        report = {'created': created, 'project_id': project.id, 'sample_observations': 100,
            'latest_summary': latest['summary'],
            'url': f'http://127.0.0.1:8511/process/monitoring?project_id={project.id}&include_synthetic=true'}
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
