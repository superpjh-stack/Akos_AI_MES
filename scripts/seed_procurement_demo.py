"""Add 100 linked synthetic purchase/receipt/usage examples to the local development DB.

Run: .venv/bin/python -m scripts.seed_procurement_demo
Existing records are preserved. Re-running validates the existing sample batch.
"""
from collections import Counter
from datetime import datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo
import json

from sqlalchemy import select
from sqlalchemy.orm import Session
from app.db.models import Project, PurchaseOrder, GoodsReceipt, OperationAudit, User
from app.db.workspace_models import ProcessResult, MaterialUsage
from app.db.session import make_engine
from app.services import operations
from app.api.workspace.procurement_contracts import ProcurementFilters, MaterialHistoryFilters
from app.services.workspace.procurement_queries import order_rows, material_history

CODE = 'SAMPLE-PROCUREMENT-100'
ACTOR = '샘플 데이터 생성'
MATERIALS = [('서보 모터 750W', 'EA'), ('컨베이어 롤러', 'EA'), ('알루미늄 프로파일', 'M'),
             ('구동 체인', 'M'), ('근접 센서', 'EA'), ('제어 케이블', 'M'),
             ('리니어 가이드', 'EA'), ('베어링', 'EA'), ('공압 실린더', 'EA'), ('제어반 부품', 'SET')]
SUPPLIERS = ['샘플 정밀구동', '샘플 자동화부품', '샘플 금속소재', '샘플 동력전달', '샘플 센서테크',
             '샘플 전장소재', '샘플 모션시스템', '샘플 기계요소', '샘플 공압솔루션', '샘플 제어기술']


def main():
    engine = make_engine()
    if engine.url.host not in ('localhost', '127.0.0.1', None):
        raise RuntimeError('This script only seeds a local development database.')
    today = operations.today()
    with Session(engine) as db, db.begin():
        project = db.scalar(select(Project).where(Project.project_code == CODE))
        created = project is None
        if created:
            project = Project(project_code=CODE, name='[샘플] 구매·자재·납기 통합 체험 100건',
                              customer='샘플 제조기업', industry='자동차', status='active', is_synthetic=True)
            db.add(project)
            db.flush()
            for i in range(100):
                group, variant = divmod(i, 20)
                qty = Decimal(20 + i * 2)
                needed = today + timedelta(days=(-1 - variant % 10) if group == 0 else
                                           (-12 if group == 4 else 3 + variant % 12))
                promised = None if group == 2 else needed + timedelta(days=3 if group == 1 else 0)
                received_on = today - timedelta(days=1 + variant % 2) if group < 4 else needed + timedelta(days=2 if variant >= 10 else -1)
                material, unit = MATERIALS[i % 10]
                order = PurchaseOrder(project_id=project.id, reference=f'SAMPLE-PO-{i+1:03}',
                                      material=material, supplier=SUPPLIERS[(i + group) % 10], quantity=qty, unit=unit,
                                      ordered_on=today-timedelta(days=35), needed_on=needed, promised_on=promised,
                                      recorded_by=ACTOR, is_synthetic=True)
                db.add(order)
                db.flush()
                received = qty if group == 4 else qty * Decimal('0.5')
                receipt = GoodsReceipt(purchase_id=order.id, reference=f'SAMPLE-GR-{i+1:03}',
                                       supplier=order.supplier, quantity=received, received_on=received_on,
                                       lot=f'SAMPLE-LOT-{i+1:03}', recorded_by=ACTOR, is_synthetic=True)
                db.add(receipt)
                db.flush()
                started = datetime.combine(received_on, time(10), ZoneInfo('Asia/Seoul'))
                result = ProcessResult(project_id=project.id, process_code=['가공', '조립', '전장', '검사'][i % 4],
                                       operator='샘플 작업자', equipment_code=f'SAMPLE-EQ-{i % 5+1:02}',
                                       part_code=f'SAMPLE-PART-{i % 10+1:02}', quantity=Decimal(1 + i % 5), unit='EA',
                                       hours=Decimal('2.5'), started_at=started, ended_at=started+timedelta(hours=2, minutes=30),
                                       lot=f'SAMPLE-OUT-{i+1:03}', recorded_by=ACTOR, is_synthetic=True)
                db.add(result)
                db.flush()
                usage = MaterialUsage(project_id=project.id, receipt_id=receipt.id, result_id=result.id,
                                      quantity=received if i % 5 == 0 else received * Decimal('0.5'), unit=unit,
                                      recorded_by=ACTOR, is_synthetic=True,
                                      cancelled_at=started+timedelta(hours=3) if i % 10 == 9 else None)
                db.add(usage)
            db.flush()
            db.add(OperationAudit(project_id=project.id, actor=ACTOR, action='sample.procurement.created',
                                  entity_id=project.id, details={'synthetic': True, 'orders': 100, 'receipts': 100,
                                                               'results': 100, 'usages': 100, 'as_of': today.isoformat()}))
        assert project.is_synthetic, 'Sample project must remain synthetic'
        db.info['principal'] = User(username='sample-verifier', role='admin', display_name=ACTOR)
        db.info['allowed_projects'] = None
        filters = dict(project_id=project.id, include_synthetic=True, page_size=100)
        orders = order_rows(db, ProcurementFilters(**filters))
        risks = order_rows(db, ProcurementFilters(**filters), risks=True)
        stocks = material_history(db, MaterialHistoryFilters(**filters))
        assert orders['total'] == stocks['total'] == risks['total'] == 100
        assert sum(len(row['usages'] or []) for row in stocks['items']) == 100
        assert all(Decimal(row['remaining']) >= 0 for row in stocks['items'])
        assert all(row['is_synthetic'] for row in orders['items'] + stocks['items'])
        assert order_rows(db, ProcurementFilters(project_id=project.id))['total'] == 0
        counts = dict(Counter(row['risk'] for row in risks['items']))
        if created:
            assert counts == {'납기 초과': 20, '지연 예상': 20, '납기 미확인': 20, '일정 내': 20, '입고 완료': 10, '지연 입고': 10}
        report = {'created': created, 'project_id': project.id, 'project_code': CODE,
                  'orders': orders['total'], 'receipt_lots': stocks['total'], 'risk_rows': risks['total'],
                  'usage_records': 100, 'risk_counts': counts, 'as_of': today.isoformat()}
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
