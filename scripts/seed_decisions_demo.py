"""Add 100 local synthetic decision reviews linked to existing sample evidence.

Run: .venv/bin/python -m scripts.seed_decisions_demo
"""
import json
from collections import Counter

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.api.workspace.agent_contracts import DecisionFilters, Review
from app.db.models import FatResult, OperationAudit, Project, PurchaseOrder, User
from app.db.session import make_engine
from app.db.workspace_models import Decision, EquipmentObservation, ProcessResult, WorkPlan
from app.services.workspace import agents

BATCH = 'SAMPLE-DECISION-100'
ACTOR = '샘플 의사결정 관리자'
USERNAME = 'sample-decision-admin'
PREFIX = '[샘플 판단'
SCENARIOS = [
    ('delivery', 'SAMPLE-PROCUREMENT-100', '핵심 자재 납기 대응', 'purchase_order', PurchaseOrder,
     [('기존 공급사 분할 입고 협의', '필수 수량 우선 입고 가능 여부 확인', '기존 규격 유지·분할 입고 검사 필요', '분할 운송비 확인 필요'),
      ('작업 순서 조정', '자재 도착 전 선행 가능한 작업 확인', '공정 간 검사 누락 방지 필요', '작업 전환 공수 확인 필요'),
      ('대체 공급사 검토', '재고·공급 가능일 확인 후 일정 재산정', '규격 적합성과 승인 여부 검토 필요', '단가와 운송비 재견적 필요')]),
    ('quality', 'SAMPLE-PRECHECK-100', 'FAT 실패 항목 재시험 준비', 'fat_result', FatResult,
     [('조건 재확인 후 재시험', '검사 가능 시간과 담당자 일정 확인', '원 시험 기준 유지·조치 전후 결과 비교', '재시험 공수 확인 필요'),
      ('원인 점검 후 재시험', '점검 완료 시점에 따라 재시험 일정 조정', '품질기준과 점검 근거 확인 필요', '추가 점검 공수 확인 필요'),
      ('검토 완료까지 시험 보류', '출하·시험 일정 영향 검토 필요', '미확인 상태에서 시험 진행 방지', '대기 비용 확인 필요')]),
    ('cost', 'SAMPLE-PROCUREMENT-100', '자재 조달 비용 비교', 'purchase_order', PurchaseOrder,
     [('기존 발주 조건 유지', '기존 약속일 재확인 필요', '기존 승인 규격 유지', '추가 단가 변경 없음이라는 가정 검토'),
      ('발주 수량·납품 회차 협의', '분할 납품 일정 조율 필요', '납품 회차별 검사 필요', '운송비와 보관비 비교 필요'),
      ('복수 공급사 재견적', '견적·승인 소요기간 추가 고려', '공급사별 규격 적합성 검토', '동일 조건으로 총비용 비교 필요')]),
    ('production', 'SAMPLE-PROCESS-100', '공정 계획·실적 차이 대응', 'process_result', ProcessResult,
     [('계획 연결과 실적 누락 점검', '실적 확인 후 잔여 일정 재산정', 'LOT·작업 기록 정합성 확인', '누락 공수 확인 필요'),
      ('후속 공정 순서 조정 검토', '병행 가능한 작업과 자원 확인', '필수 검사 순서 유지 필요', '전환 작업 공수 확인 필요'),
      ('추가 인력 배치 검토', '작업 숙련도와 투입 가능시간 확인', '신규 투입자 작업 기준 확인', '추가 인건비 검토 필요')]),
    ('other', 'SAMPLE-PROCESS-100', '설비 관측 기록 확인', 'equipment_observation', EquipmentObservation,
     [('담당자에게 현장 상태 확인', '현장 확인 후 작업 가능 여부 판단', '기록과 실제 설비 상태 대조', '확인 공수 검토 필요'),
      ('다음 작업 전 관측 재등록', '관측 가능 시각과 작업 일정 확인', '최신 상태와 측정값 확인', '재관측 공수 확인 필요'),
      ('관련 작업 계획 함께 검토', '설비 상태와 배정 계획 대조', '사용 전 확인 절차 점검', '계획 변경 비용 검토 필요')]),
]


def main():
    engine = make_engine()
    if engine.url.host not in ('localhost', '127.0.0.1', None):
        raise RuntimeError('Local development database only.')
    with Session(engine) as db, db.begin():
        db.execute(text('select pg_advisory_xact_lock(hashtextextended(:batch, 0))'), {'batch': BATCH})
        db.info['principal'] = User(username=USERNAME, display_name=ACTOR, role='admin')
        db.info['allowed_projects'] = None
        actor = f'{ACTOR} ({USERNAME})'
        existing = db.scalar(select(func.count()).select_from(Decision).where(Decision.recorded_by == actor))
        if existing not in (0, 100):
            raise RuntimeError('Incomplete sample batch; preserve existing records and investigate.')
        projects = {}
        for code in {scenario[1] for scenario in SCENARIOS}:
            project = db.scalar(select(Project).where(Project.project_code == code))
            if project is None or not project.is_synthetic:
                raise RuntimeError(f'Required synthetic project missing: {code}')
            projects[code] = project
        if not existing:
            for kind, code, title, source_kind, model, alternatives in SCENARIOS:
                project = projects[code]
                source_rows = list(db.scalars(select(model).where(
                    model.project_id == project.id, model.is_synthetic.is_(True)).order_by(model.id).limit(20)))
                if len(source_rows) < 20:
                    raise RuntimeError(f'Need 20 synthetic {source_kind} records in {code}')
                plans = list(db.scalars(select(WorkPlan).where(
                    WorkPlan.project_id == project.id, WorkPlan.is_synthetic.is_(True)).order_by(WorkPlan.id).limit(20)))
                for i, source in enumerate(source_rows):
                    options = [dict(label=label, delivery_impact=delivery, quality_impact=quality,
                                    cost_impact=cost if i % 4 else None)
                               for label, delivery, quality, cost in alternatives[:2 if i % 2 == 0 else 3]]
                    chosen = options[i % len(options)]['label']
                    refs = [dict(kind=source_kind, id=source.id)]
                    if kind == 'production' and plans:
                        refs.append(dict(kind='work_plan', id=plans[i % len(plans)].id))
                    agents.decide(db, Review(project_id=project.id, include_synthetic=True,
                        issue=f'{PREFIX} {kind}-{i+1:03}] {title}', problem_type=kind, options=options,
                        selected_option=chosen,
                        rationale=f'[가상 검토 시나리오] {chosen}을 우선 검토하는 사례입니다. '
                            '연결된 샘플 원자료는 화면 체험용이며, 위 영향은 확정 사실이나 실제 조치 결과가 아닙니다. '
                            '실행 전 담당자·가능 일정·규격·비용을 확인해야 합니다.', evidence_ids=refs))
            db.add(OperationAudit(project_id=projects['SAMPLE-PROCESS-100'].id, actor=ACTOR,
                action='sample.decisions.created', entity_id=projects['SAMPLE-PROCESS-100'].id,
                details={'batch': BATCH, 'synthetic': True, 'count': 100}))
            db.flush()
        result = agents.decisions(db, DecisionFilters(include_synthetic=True, search=PREFIX, page_size=100))
        rows = result['items']
        assert result['total'] == len(rows) == 100
        assert all(row['is_synthetic'] and row['evidence'] for row in rows)
        counts = Counter(row['problem_type'] for row in rows)
        assert set(counts.values()) == {20}
        assert agents.decisions(db, DecisionFilters(search=PREFIX))['total'] == 0
        report = {'created': not existing, 'total': result['total'], 'by_type': dict(counts),
                  'projects': {code: p.id for code, p in projects.items()},
                  'evidence_links': sum(len(row['evidence']) for row in rows),
                  'url': 'http://localhost:8511/agents/decisions?include_synthetic=true&search=%5B%EC%83%98%ED%94%8C%20%ED%8C%90%EB%8B%A8'}
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
