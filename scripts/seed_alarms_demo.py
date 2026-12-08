"""Seed and verify 100 synthetic PLC alarm examples in the local development DB.

Run: .venv/bin/python -m scripts.seed_alarms_demo
Requires the procurement demo project; repeated runs preserve existing records.
"""
import json
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import OperationAudit, Project, User
from app.db.session import make_engine
from app.db.workspace_models import AlarmEvent
from app.api.workspace.fat_contracts import FatFilters
from app.services.workspace.fat import event_list, valid_equipment
from scripts.seed_procurement_demo import ACTOR, CODE

SCENARIOS = [
    ('ALM-101', 'critical', '서보 드라이브 과부하 감지'),
    ('ALM-102', 'warning', '공압 공급 압력 하한 경고'),
    ('ALM-103', 'warning', '제품 감지 센서 응답 지연'),
    ('ALM-104', 'critical', '컨베이어 구동부 정지 신호'),
    ('ALM-105', 'info', '운전 모드 전환 알림'),
    ('ALM-106', 'warning', '모터 온도 상한 접근'),
    ('ALM-107', 'critical', '안전 인터록 입력 감지'),
    ('ALM-108', 'warning', 'PLC 통신 응답 시간 초과'),
    ('ALM-109', 'info', '원점 복귀 완료 알림'),
    ('ALM-110', 'warning', '윤활 점검 주기 도래'),
]
# Uneven frequencies make the code ranking useful to explore.
WEIGHTS = [25, 20, 15, 10, 8, 7, 5, 4, 3, 3]


def main():
    engine = make_engine()
    if engine.url.host not in ('localhost', '127.0.0.1', None):
        raise RuntimeError('This script only seeds a local development database.')
    with Session(engine) as db, db.begin():
        project = db.scalar(select(Project).where(Project.project_code == CODE).with_for_update())
        if project is None or not project.is_synthetic:
            raise RuntimeError('Run seed_procurement_demo first; a synthetic sample project is required.')
        db.info['principal'] = User(username='sample-verifier', role='admin', display_name=ACTOR)
        db.info['allowed_projects'] = None
        equipment = [f'SAMPLE-EQ-{i:02}' for i in range(1, 6)]
        assert valid_equipment(db, project, equipment) == set(equipment)
        existing = list(db.scalars(select(AlarmEvent).where(
            AlarmEvent.project_id == project.id, AlarmEvent.event_key.startswith('SAMPLE-ALARM-'))))
        created = not existing
        if created:
            now = datetime.now(ZoneInfo('Asia/Seoul')).replace(microsecond=0)
            scenarios = [scenario for scenario, count in zip(SCENARIOS, WEIGHTS) for _ in range(count)]
            for i, (code, severity, message) in enumerate(scenarios):
                occurred = now - timedelta(hours=((i * 37) % 336) + 1, minutes=i % 60)
                duration = 0 if i % 10 == 1 else 30 + (i * 53) % 1800
                cleared = None if i % 4 == 0 else occurred + timedelta(seconds=duration)
                db.add(AlarmEvent(project_id=project.id, equipment_code=equipment[i % 5],
                    code=code, severity=severity, source='csv' if i % 5 else 'manual',
                    event_key=f'SAMPLE-ALARM-{i+1:03}', occurred_at=occurred, cleared_at=cleared,
                    message=f'[샘플 · 실제 PLC 기록 아님] {message} · 설비 {i % 5 + 1} 시나리오 {i+1:03}',
                    recorded_by=ACTOR, is_synthetic=True))
            db.add(OperationAudit(project_id=project.id, actor=ACTOR, action='sample.alarms.created',
                entity_id=project.id, details={'synthetic': True, 'alarms': 100, 'equipment': 5}))
            db.flush()
        else:
            assert len(existing) == 100 and all(row.is_synthetic for row in existing)
        filters = dict(project_id=project.id, include_synthetic=True, page_size=100)
        result = event_list(db, FatFilters(**filters), AlarmEvent)
        assert result['summary'] == {'total': 100, 'critical': 40, 'missing_clearance': 25}
        assert all(row['is_synthetic'] for row in result['items'])
        assert any(row['duration_seconds'] == 0 for row in result['items'])
        assert len(result['by_code']) == 10 and len(result['by_equipment']) == 5
        assert event_list(db, FatFilters(project_id=project.id), AlarmEvent)['total'] == 0
        assert event_list(db, FatFilters(**filters, clearance='missing'), AlarmEvent)['total'] == 25
        assert event_list(db, FatFilters(**filters, severity='critical'), AlarmEvent)['total'] == 40
        report = {'created': created, 'project_id': project.id, **result['summary'],
            'url': f'http://127.0.0.1:8511/fat/alarms?project_id={project.id}&include_synthetic=true'}
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
