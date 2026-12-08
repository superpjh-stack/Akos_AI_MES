"""Seed 100 synthetic process results and linked plans/LOT usage locally.
Run: .venv/bin/python -m scripts.seed_process_demo
Re-running preserves the batch and user edits.
"""
import json
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo
from sqlalchemy import select, text, func
from sqlalchemy.orm import Session
from app.db.models import Project, User, PurchaseOrder, GoodsReceipt, OperationAudit
from app.db.session import make_engine
from app.api.workspace.process_contracts import PlanIn, ResultIn, UsageIn, ProcessFilters
from app.services.workspace import process, process_queries
from app.services.operations import today

CODE = 'SAMPLE-PROCESS-100'
ACTOR = '샘플 생산 관리자'


def main():
    engine = make_engine()
    if engine.url.host not in ('localhost', '127.0.0.1', None):
        raise RuntimeError('Local development database only.')
    with Session(engine) as db, db.begin():
        db.execute(text('select pg_advisory_xact_lock(hashtextextended(:code, 0))'), {'code': CODE})
        project = db.scalar(select(Project).where(Project.project_code == CODE))
        created = project is None
        db.info['principal'] = User(username='sample-process-admin', display_name=ACTOR, role='admin')
        db.info['allowed_projects'] = None
        if created:
            project = Project(project_code=CODE, name='[샘플] 공정실적·자재투입·LOT 체험 100건',
                              customer='샘플 제조기업', industry='자동차', status='active', is_synthetic=True)
            db.add(project)
            db.flush()
            for i in range(100):
                day = today()-timedelta(days=1+i % 14)
                started = datetime.combine(day, time(8+i % 7), ZoneInfo('Asia/Seoul'))
                unit = 'KG' if i % 5 == 0 else 'EA'
                common = dict(project_id=project.id,
                    process_code=['SAMPLE-절단', 'SAMPLE-가공', 'SAMPLE-조립', 'SAMPLE-전장', 'SAMPLE-검사'][i % 5],
                    operator=f'샘플 작업자 {i % 6+1}', equipment_code=f'SAMPLE-PROC-EQ-{i % 8+1:02}',
                    part_code=f'SAMPLE-PROC-PART-{i % 10+1:02}', unit=unit)
                plan = process.save(db, 'plans', PlanIn(**common, planned_quantity=20+i % 10,
                    planned_hours=3, due_on=day, approved=True)) if i < 80 else None
                result = process.save(db, 'results', ResultIn(**common, plan_id=plan.id if plan else None,
                    quantity=10+i % 10, hours=1+i % 3, started_at=started,
                    ended_at=started+timedelta(hours=2), is_rework=i < 15,
                    lot=f'SAMPLE-PROC-OUT-{i+1:03}'))
                if i >= 90:
                    process.cancel(db, 'results', result.id, result.version)
                    continue
                order = PurchaseOrder(project_id=project.id, reference=f'SAMPLE-PROC-PO-{i+1:03}',
                    material=f'[샘플] 투입 소재 {i % 10+1}', supplier='샘플 소재기업', quantity=100, unit=unit,
                    ordered_on=day-timedelta(days=7), needed_on=day, promised_on=day-timedelta(days=2),
                    recorded_by=ACTOR, is_synthetic=True)
                db.add(order)
                db.flush()
                receipt = GoodsReceipt(purchase_id=order.id, reference=f'SAMPLE-PROC-GR-{i+1:03}',
                    supplier=order.supplier, quantity=100, received_on=day-timedelta(days=2),
                    lot=f'SAMPLE-PROC-IN-{i+1:03}', recorded_by=ACTOR, is_synthetic=True)
                db.add(receipt)
                db.flush()
                process.save(db, 'material-usages', UsageIn(project_id=project.id,
                    receipt_id=receipt.id, result_id=result.id, quantity=20+i % 10, unit=unit))
            db.add(OperationAudit(project_id=project.id, actor=ACTOR, action='sample.process.created',
                entity_id=project.id, details={'synthetic': True, 'results': 100, 'plans': 80, 'usages': 90}))
            db.flush()
        assert project.is_synthetic
        filters = ProcessFilters(project_id=project.id, include_synthetic=True, page_size=100)
        results = process_queries.rows(db, 'results', filters)
        plans = process_queries.rows(db, 'plans', filters)
        usages = process_queries.rows(db, 'material-usages', filters)
        assert results['total'] == 100
        assert all(row.is_synthetic for row in results['items'])
        if created:
            assert results['summary']['total'] == 90
            assert results['summary']['rework'] == 15
            assert results['summary']['unlinked'] == 10
            assert plans['total'] == 80 and usages['total'] == 90
        assert process_queries.rows(db, 'results', ProcessFilters(project_id=project.id))['total'] == 0
        audits = db.scalar(select(func.count()).select_from(OperationAudit).where(
            OperationAudit.project_id == project.id, OperationAudit.action == 'process.results.created'))
        assert audits == 100
        report = {'created': created, 'project_id': project.id, 'results': results['total'],
            'plans': plans['total'], 'material_usages': usages['total'], 'summary': results['summary'],
            'url': f'http://127.0.0.1:8511/process/results?project_id={project.id}&include_synthetic=true&tab=results'}
    print(json.dumps(report, ensure_ascii=False, indent=2, default=str))


if __name__ == '__main__':
    main()
