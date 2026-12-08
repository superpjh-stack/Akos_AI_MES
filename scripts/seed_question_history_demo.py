"""Create 100 synthetic question-history entries with real structured-query results.
Run: .venv/bin/python -m scripts.seed_question_history_demo
"""
import json
from collections import Counter
from datetime import timedelta
from sqlalchemy import select, text
from sqlalchemy.orm import Session
from app.api.workspace.agent_contracts import Ask, HistoryFilters
from app.db.models import Project, User, OperationAudit
from app.db.workspace_models import Question
from app.db.session import make_engine
from app.services.operations import today
from app.services.workspace import agents

BATCH = 'SAMPLE-QUESTION-HISTORY-100'
PREFIX = '[샘플 질문'
USERNAME = 'sample-question-history'
SCENARIOS = [
    ('purchase_delays', 'purchase', 'SAMPLE-PROCUREMENT-100', '납기 초과 미입고 발주 확인'),
    ('fat_failures', 'fat', 'SAMPLE-PRECHECK-100', '실패 시험과 반복 항목 검토'),
    ('process_progress', 'process', 'SAMPLE-PROCESS-100', '공정별 승인 계획 대비 완료 실적 비교'),
    ('quality_summary', 'quality', 'SAMPLE-PRECHECK-100', '초회·최종 FAT 합격률 확인'),
    (None, 'all', 'SAMPLE-PROCESS-100', '다음 생산회의에서 확인할 사항은?'),
]


def main():
    engine = make_engine()
    if engine.url.host not in ('localhost', '127.0.0.1', None):
        raise RuntimeError('Local development database only.')
    with Session(engine) as db, db.begin():
        db.execute(text('select pg_advisory_xact_lock(hashtextextended(:batch, 0))'), {'batch': BATCH})
        user = db.scalar(select(User).where(User.username == USERNAME))
        if user is None:
            # Attribution only; no login credentials or administrative account are created.
            user = User(username=USERNAME, display_name='테스트용 샘플 질문', role='viewer', active=False, password_hash='!disabled-sample-account')
            db.add(user)
            db.flush()
        if user.active or user.role != 'viewer':
            raise RuntimeError('Sample attribution user must remain disabled and read-only.')
        db.info['principal'] = User(id=user.id, username=USERNAME, display_name=user.display_name, role='admin')
        db.info['allowed_projects'] = None
        existing = list(db.scalars(select(Question).where(Question.user_id == user.id, Question.question.startswith(PREFIX))))
        if len(existing) not in (0, 100):
            raise RuntimeError('Partial sample batch found; preserve it and investigate.')
        created = not existing
        if created:
            for kind, area, code, question in SCENARIOS:
                project = db.scalar(select(Project).where(Project.project_code == code))
                if project is None or not project.is_synthetic:
                    raise RuntimeError(f'Required synthetic project missing: {code}')
                for i in range(20):
                    days = (None, 7, 14, 30)[i % 4]
                    period = '전체 기간' if days is None else f'최근 {days}일'
                    agents.ask(db, Ask(project_id=project.id, area=area, query_type=kind,
                        include_synthetic=True, start=None if days is None else today()-timedelta(days=days-1),
                        end=None if days is None else today(),
                        question=f'{PREFIX} {kind or "free"}-{i+1:03}] {period} · {question}'))
            db.add(OperationAudit(project_id=project.id, actor='테스트용 샘플 질문 생성',
                action='sample.question_history.created', entity_id=project.id,
                details={'batch': BATCH, 'count': 100, 'synthetic': True, 'sample_user_id': user.id}))
            db.flush()
        result = agents.questions(db, HistoryFilters(include_synthetic=True, search=PREFIX, user_id=user.id, page_size=100))
        assert result['total'] == len(result['items']) == 100
        assert all(row['is_synthetic'] for row in result['items'])
        modes = Counter(row['mode'] for row in result['items'])
        kinds = Counter(row['query_type'] or 'free' for row in result['items'])
        assert modes == {'structured': 80, 'unconnected': 20}
        assert set(kinds.values()) == {20}
        assert any(row['evidence_total'] > 0 for row in result['items'])
        assert agents.questions(db, HistoryFilters(search=PREFIX, user_id=user.id))['total'] == 0
        report = {'created': created, 'total': 100, 'by_type': dict(kinds), 'by_mode': dict(modes),
                  'sample_user_id': user.id, 'entries_with_evidence': sum(row['evidence_total'] > 0 for row in result['items']),
                  'url': f'http://localhost:8511/agents/history?include_synthetic=true&user_id={user.id}&search=%5B%EC%83%98%ED%94%8C%20%EC%A7%88%EB%AC%B8'}
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
