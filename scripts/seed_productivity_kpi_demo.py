"""Connect existing synthetic process results to project-specific sample KPI targets.
Run: .venv/bin/python -m scripts.seed_productivity_kpi_demo
"""
import json
from collections import Counter
from datetime import timedelta
from zoneinfo import ZoneInfo
from sqlalchemy import select, text
from sqlalchemy.orm import Session
from app.api.workspace.kpi import Definition, Target, ReviseTarget
from app.api.workspace.analytics_contracts import ProductionFilters
from app.db.models import Project, User, OperationAudit
from app.db.workspace_models import ProcessResult, KpiDefinition, KpiTarget
from app.db.session import make_engine
from app.services.workspace import kpi, kpi_targets

CODE = 'SAMPLE-PROCESS-100'
SPECS = [
    ('SAMPLE-KPI-EA', '[샘플] 일 생산량 EA', 'production_quantity', 'EA', 'higher', 60),
    ('SAMPLE-KPI-KG', '[샘플] 일 생산량 KG', 'production_quantity', 'KG', 'higher', 15),
    ('SAMPLE-KPI-HOURS', '[샘플] 일 작업 공수', 'actual_hours', 'h', 'lower', 13),
    ('SAMPLE-KPI-LEAD', '[샘플] 평균 작업 리드타임', 'lead_time_hours', 'h', 'lower', 1.8),
    ('SAMPLE-KPI-UPTIME', '[샘플] 설비가동률', 'uptime_rate', '%', 'higher', 85),
]


def main():
    engine = make_engine()
    if engine.url.host not in ('localhost', '127.0.0.1', None):
        raise RuntimeError('Local development database only.')
    with Session(engine) as db, db.begin():
        db.execute(text('select pg_advisory_xact_lock(hashtextextended(:key, 0))'), {'key': 'SAMPLE-PRODUCTIVITY-KPI'})
        project = db.scalar(select(Project).where(Project.project_code == CODE))
        if project is None or not project.is_synthetic:
            raise RuntimeError('Run seed_process_demo first.')
        db.info['principal'] = User(username='sample-kpi-admin', display_name='샘플 KPI 관리자', role='admin')
        db.info['allowed_projects'] = None
        results = list(db.scalars(select(ProcessResult).where(ProcessResult.project_id == project.id)))
        days = [r.started_at.astimezone(ZoneInfo('Asia/Seoul')).date() for r in results]
        if not days:
            raise RuntimeError('Sample process results are required.')
        start, end = min(days), max(days)
        middle = start + timedelta(days=(end-start).days//2+1)
        created = 0
        ids = []
        for key, name, formula, unit, direction, value in SPECS:
            definition = db.scalar(select(KpiDefinition).where(KpiDefinition.key == key))
            if definition is None:
                result = kpi_targets.save_definition(db, Definition(key=key, name=name, formula_key=formula,
                    unit=unit, direction=direction, active=True))
                definition = db.get(KpiDefinition, result['id'])
            if (definition.formula_key, definition.unit, definition.direction) != (formula, unit, direction):
                raise RuntimeError(f'Sample definition has changed: {key}')
            ids.append(definition.id)
            existing = list(db.scalars(select(KpiTarget).where(KpiTarget.definition_id == definition.id,
                KpiTarget.project_id == project.id)))
            if existing:
                continue  # Preserve user revisions and values.
            target = kpi_targets.save_target(db, Target(definition_id=definition.id, project_id=project.id,
                target=value, valid_from=start, valid_to=end, owner='샘플 생산 담당'))
            created += 1
            if formula == 'production_quantity' and unit == 'EA':
                kpi_targets.save_target(db, ReviseTarget(target=90, valid_from=middle, valid_to=end,
                    owner='샘플 생산 담당', revision=1), target['id'])
                created += 1
        report = kpi.productivity(db, ProductionFilters(project_id=project.id, include_synthetic=True,
            start=start, end=end, page_size=100))
        comparisons = [r for r in report['comparisons'] if r['definition_id'] in ids]
        daily = [r for r in report['target_trend'] if r['definition_id'] in ids]
        assert report['rows']['total'] == 90
        assert len(comparisons) == 5 and daily
        assert all(r['target_is_synthetic'] for r in daily if r['target'] is not None)
        uptime = next(r for r in comparisons if r['definition_id'] == ids[-1])
        assert uptime['actual'] is None and uptime['status'] == 'unavailable'
        if created:
            counts = Counter(r['status'] for r in daily)
            assert counts['met'] > 0 and counts['unmet'] > 0
            db.add(OperationAudit(project_id=project.id, actor='샘플 KPI 관리자',
                action='sample.productivity_kpi.created', entity_id=project.id,
                details={'synthetic': True, 'definitions': ids, 'targets_created': created}))
        output = {'targets_created': created, 'project_id': project.id, 'source_records': len(results),
            'active_evidence_records': report['rows']['total'], 'definitions': 5,
            'daily_comparisons': len(daily), 'daily_status': dict(Counter(r['status'] for r in daily)),
            'url': f'http://localhost:8511/kpi/productivity?project_id={project.id}&include_synthetic=true&start={start}&end={end}'}
    print(json.dumps(output, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
