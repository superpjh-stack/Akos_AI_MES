from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy import select, func

from app.db.models import OperationAudit, GoodsReceipt, FatResult
from app.services import operations as service

BASE = '/api/platform'


def new_project(client, code='ACOS-TEST', synthetic=False):
    r = client.post(BASE+'/projects', json={'project_code': code, 'name': '자동화 설비', 'customer': '검증 고객',
        'industry': '자동차', 'is_synthetic': synthetic, 'recorded_by': '검증 담당'})
    assert r.status_code == 201, r.text
    return r.json()['id']


def order(client, pid, **kw):
    body = dict(reference='PO-1', material='Lifter 모터', supplier='검증 공급사', quantity='10.500', unit='EA',
                ordered_on='2026-01-01', needed_on='2026-01-10', promised_on='2026-01-12', recorded_by='구매 담당') | kw
    return client.post(f'{BASE}/projects/{pid}/purchases', json=body)


def receipt(client, oid, quantity, ref='GR-1', **kw):
    return client.post(f'{BASE}/purchases/{oid}/receipts', json=dict(reference=ref, quantity=quantity,
                       received_on='2026-01-09', lot='LOT-01', recorded_by='입고 담당') | kw)


def fat(client, pid, **kw):
    return client.post(f'{BASE}/projects/{pid}/fat', json=dict(item_code='FAT-01', standard='리프터 시험 v1',
        tested_on='2026-01-10', result='FAIL', issue='상승 중 간섭', action='', previous_id=None, recorded_by='품질 담당') | kw)


def test_end_to_end_receipts_and_retest_preserve_evidence(client, db):
    pid = new_project(client)
    r = order(client, pid)
    assert r.status_code == 201, r.text
    oid = r.json()['id']
    assert receipt(client, oid, '4.250').json()['remaining'] == '6.250'
    assert receipt(client, oid, '6.250', 'GR-2').json()['risk'] == '입고 완료'
    fail = fat(client, pid).json()
    retry = fat(client, pid, previous_id=fail['id'], action='간섭부 수정', result='PASS', issue='').json()
    detail = client.get(f'{BASE}/projects/{pid}').json()
    assert len(detail['fat']) == 2
    assert detail['fat'][0]['id'] == retry['id'] and detail['fat'][0]['is_latest']
    assert detail['fat'][1]['result'] == 'FAIL' and not detail['fat'][1]['is_latest']
    assert len(detail['purchases'][0]['receipts']) == 2
    assert len(detail['audit']) == 6
    assert client.get(BASE+'/overview').json()['open_fails'] == 0
    assert client.delete(f'/api/projects/{pid}').status_code == 409


def test_invalid_receipts_leave_no_business_or_audit_rows(client, db):
    pid = new_project(client)
    oid = order(client, pid).json()['id']
    receipt(client, oid, '9')
    before = db.scalar(select(func.count()).select_from(OperationAudit))
    assert receipt(client, oid, '2', 'GR-over').status_code == 409
    assert receipt(client, oid, '1', 'GR-1').status_code == 409
    assert receipt(client, oid, '1', 'GR-old', received_on='2025-12-31').status_code == 400
    assert receipt(client, oid, '1', 'GR-future', received_on='2099-01-01').status_code == 400
    assert db.scalar(select(func.count()).select_from(GoodsReceipt)) == 1
    assert db.scalar(select(func.count()).select_from(OperationAudit)) == before


@pytest.mark.parametrize('quantity', ['0', '-1', '1.0001', 'NaN', 'Infinity', '100000000000'])
def test_quantity_validation(client, quantity):
    pid = new_project(client)
    assert order(client, pid, quantity=quantity).status_code == 422


def test_retests_reject_cross_project_branch_and_changed_standard(client):
    a, b = new_project(client, 'A'), new_project(client, 'B')
    first = fat(client, a).json()['id']
    assert fat(client, b, previous_id=first, action='조치').status_code == 400
    assert fat(client, a, previous_id=first).status_code == 422
    assert fat(client, a, previous_id=first, action='조치', item_code='OTHER').status_code == 400
    assert fat(client, a, previous_id=first, action='조치', standard='v2').status_code == 400
    assert fat(client, a, previous_id=first, action='조치', tested_on='2026-01-09').status_code == 400
    second = fat(client, a, previous_id=first, action='1차 조치').json()['id']
    assert fat(client, a, previous_id=first, action='중복 재시험').status_code == 409
    last = fat(client, a, previous_id=second, action='2차 조치', result='PASS').json()['id']
    assert fat(client, a, previous_id=last, action='PASS 재시험').status_code == 400
    rows = client.get(f'{BASE}/projects/{a}').json()['fat']
    assert [x['result'] for x in rows] == ['PASS', 'FAIL', 'FAIL']


def test_synthetic_exclusion_missing_data_and_overdue(client, monkeypatch):
    monkeypatch.setattr(service, 'today', lambda: date(2026, 1, 8))
    real, syn = new_project(client, 'REAL'), new_project(client, 'SYN', True)
    assert order(client, real).json()['risk'] == '지연 예상'
    order(client, real, reference='UNKNOWN', promised_on=None)
    order(client, syn)
    fat(client, real, tested_on='2026-01-08')
    fat(client, syn, tested_on='2026-01-08')
    data = client.get(BASE+'/overview').json()
    assert data['project_count'] == 1 and data['purchase_count'] == 2 and data['open_fails'] == 1
    assert len(data['delayed_purchases']) == 1 and data['unknown_delivery_count'] == 1
    assert all(k['actual'] is None for k in data['kpis'])
    assert client.get(BASE+'/overview?include_synthetic=true').json()['open_fails'] == 2
    monkeypatch.setattr(service, 'today', lambda: date(2026, 1, 11))
    assert len(client.get(BASE+'/overview').json()['delayed_purchases']) == 2


def test_validation_missing_and_duplicates(client):
    assert client.get(BASE+'/projects/99999').status_code == 404
    assert receipt(client, 99999, '1').status_code == 404
    pid = new_project(client)
    assert order(client, pid, needed_on='2025-12-31').status_code == 422
    assert order(client, pid, material='  ').status_code == 422
    assert fat(client, pid, issue='').status_code == 422
    assert fat(client, pid, tested_on='2099-01-01').status_code == 400
    assert order(client, pid).status_code == 201
    assert order(client, pid).status_code == 409
    r = client.post(BASE+'/projects', json={'project_code':'ACOS-TEST','name':'중복','customer':'고객','industry':'자동차','recorded_by':'담당'})
    assert r.status_code == 409


def test_existing_quote_project_is_shared(client):
    from tests.nonghyup import api_body
    quote = client.post('/api/quotes', json=api_body()).json()
    pid = quote['project_id']
    assert order(client, pid).status_code == 201
    detail = client.get(f'{BASE}/projects/{pid}').json()
    assert detail['quotes'][0]['id'] == quote['id']
    assert client.delete(f'/api/projects/{pid}').json()['error']['code'] == 'project_has_operations'


def test_concurrent_receipts_do_not_overbook(engine):
    """독립 트랜잭션 두 개가 동시에 잔량을 소진해도 한 건만 성공해야 한다."""
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    from sqlalchemy.orm import Session
    from sqlalchemy import delete
    from app.db.models import Project, PurchaseOrder
    from app.services.quotes import QuoteError

    with Session(engine) as session, session.begin():
        p = Project(project_code='CONCURRENCY-TEST', name='격리 동시성 검증', customer='검증', industry='자동차', is_synthetic=True)
        session.add(p)
        session.flush()
        pid = p.id
        po = PurchaseOrder(project_id=pid, reference='PO-lock', material='검증', supplier='검증', quantity=Decimal('10'),
                           unit='EA', ordered_on=date(2026,1,1), needed_on=date(2026,1,10), recorded_by='검증', is_synthetic=True)
        session.add(po)
        session.flush()
        oid = po.id
    ready = Barrier(2)

    def worker(n):
        with Session(engine) as session:
            ready.wait(timeout=10)
            try:
                with session.begin():
                    service.receive(session, oid, {'reference': f'GR-{n}', 'quantity': Decimal('7'),
                                    'received_on': date(2026,1,5), 'lot':'LOCK-LOT','recorded_by':'검증'})
                return 'saved'
            except QuoteError as e:
                return e.code
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            assert sorted(pool.map(worker, [1, 2])) == ['over_receipt', 'saved']
        with Session(engine) as session:
            assert session.scalar(select(func.sum(GoodsReceipt.quantity)).where(GoodsReceipt.purchase_id==oid)) == Decimal('7')
            assert session.scalar(select(func.count()).select_from(OperationAudit).where(OperationAudit.project_id==pid)) == 1
    finally:
        with Session(engine) as session, session.begin():
            session.execute(delete(OperationAudit).where(OperationAudit.project_id==pid))
            session.execute(delete(GoodsReceipt).where(GoodsReceipt.purchase_id==oid))
            session.execute(delete(PurchaseOrder).where(PurchaseOrder.id==oid))
            session.execute(delete(Project).where(Project.id==pid))
