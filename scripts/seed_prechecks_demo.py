"""Create 100 local synthetic precheck scenarios, preserving all existing data.

Run: .venv/bin/python -m scripts.seed_prechecks_demo
"""
import json
from datetime import timedelta
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.db.session import make_engine
from app.db.models import Project, FatResult, OperationAudit, User
from app.db.workspace_models import QualityStandard
from app.api.workspace.fat_contracts import FatFilters, CheckIn, CheckUpdate
from app.services.workspace import fat_checks
from app.services.operations import today

CODE = 'SAMPLE-PRECHECK-100'
ACTOR = '샘플 점검 관리자'
SCENARIOS = [
    ('위치 정밀도', '반복 위치 편차 0.18 mm 관측', '반복 측정값과 원점 복귀 상태 확인', 0, 0.1, 'mm'),
    ('공압 유지', '유지 압력 0.38 MPa 관측', '공급 압력과 연결부 누설 확인', 0.5, 0.7, 'MPa'),
    ('사이클 시간', '시험 사이클 38초 관측', '이송 및 대기 단계별 시간 확인', 0, 30, 's'),
    ('모터 온도', '시험 중 모터 온도 86도 관측', '냉각 상태와 부하 조건 확인', 0, 80, '℃'),
    ('체결 토크', '체결 토크 16 N·m 관측', '공구 설정과 재측정값 확인', 18, 22, 'N·m'),
    ('센서 응답', '센서 응답 지연 180 ms 관측', '감지 거리와 입력 신호 확인', 0, 100, 'ms'),
    ('배선 상태', '단자 식별표 누락 관측', '배선도와 단자 식별표 대조', None, None, None),
    ('안전 커버', '커버 고정부 풀림 관측', '고정 상태와 간섭 여부 확인', None, None, None),
    ('표면 상태', '제품 접촉면 긁힘 관측', '접촉면과 이송 가이드 육안 확인', None, None, None),
    ('표시등 동작', '상태 표시등 점등 누락 관측', '운전 상태별 표시등 동작 확인', None, None, None),
]


def main():
    engine = make_engine()
    if engine.url.host not in ('localhost', '127.0.0.1', None):
        raise RuntimeError('Local development database only.')
    with Session(engine) as db, db.begin():
        # Serialize reruns of this named sample batch.
        from sqlalchemy import text
        db.execute(text('select pg_advisory_xact_lock(hashtextextended(:code, 0))'), {'code': CODE})
        project = db.scalar(select(Project).where(Project.project_code == CODE))
        created = project is None
        db.info['principal'] = User(username='sample-precheck-admin', display_name=ACTOR, role='admin')
        db.info['allowed_projects'] = None
        if created:
            project = Project(project_code=CODE, name='[샘플] 사전점검 추천·실행 체험 100건',
                customer='샘플 제조기업', industry='자동차', status='active', is_synthetic=True)
            db.add(project)
            db.flush()
            standards = []
            for i, (name, issue, instruction, lower, upper, unit) in enumerate(SCENARIOS):
                standard = QualityStandard(code=f'SAMPLE-CHECK-{i+1:02}', name=f'[샘플] {name}',
                    judgment_type='numeric' if unit else 'visual', lower=lower, upper=upper, unit=unit,
                    valid_from=today()-timedelta(days=365), approved_by=ACTOR, is_synthetic=True)
                db.add(standard)
                standards.append(standard)
            db.flush()
            for i in range(100):
                name, issue, instruction, lower, upper, unit = SCENARIOS[i % 10]
                standard = standards[i % 10]
                test = FatResult(project_id=project.id, item_code=standard.code,
                    standard=f'[샘플] {lower}~{upper} {unit}' if unit else f'[샘플] {instruction}',
                    tested_on=today()-timedelta(days=1+i % 14), result='FAIL',
                    issue=f'[가상 시험 {i+1:03}] {issue}', action=f'[점검안] {instruction}',
                    recorded_by=ACTOR, is_synthetic=True)
                db.add(test)
                db.flush()
                # 40 unregistered candidates, 35 open, 25 completed.
                if i >= 40:
                    row = fat_checks.save(db, CheckIn(project_id=project.id, item=test.item_code,
                        source_fat_id=test.id, standard_revision_id=standard.id,
                        assignee=['샘플 김품질', '샘플 이설비', '샘플 박전장', '샘플 최검사'][i % 4],
                        note=f'[샘플 점검 계획] {instruction}'))
                    if i >= 75:
                        fat_checks.update(db, row['id'], CheckUpdate(version=row['version'], status='done',
                            assignee=row['assignee'], note=f'[샘플 완료 기록] {instruction} 실시. 실제 점검 및 FAT 합격 기록이 아닙니다.'))
            db.add(OperationAudit(project_id=project.id, actor=ACTOR, action='sample.prechecks.created',
                entity_id=project.id, details={'synthetic': True, 'scenarios': 100, 'candidates': 40, 'open': 35, 'done': 25}))
            db.flush()
        assert project.is_synthetic
        filters = FatFilters(project_id=project.id, include_synthetic=True, page_size=100)
        candidates = fat_checks.list_checks(db, filters, candidates=True)
        checks = fat_checks.list_checks(db, filters, candidates=False)
        assert candidates['total'] + checks['total'] == 100
        assert all(r['is_synthetic'] for r in candidates['items'] + checks['items'])
        if created:
            assert candidates['total'] == 40 and checks['summary'] == {'open': 35, 'done': 25}
        for is_candidate in (True, False):
            assert fat_checks.list_checks(db, FatFilters(project_id=project.id), candidates=is_candidate)['total'] == 0
        report = {'created': created, 'project_id': project.id, 'candidates': candidates['total'],
            'saved': checks['total'], **checks['summary'],
            'url': f'http://127.0.0.1:8511/fat/prechecks?project_id={project.id}&include_synthetic=true'}
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
