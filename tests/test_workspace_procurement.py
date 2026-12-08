from datetime import date

import pytest
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.access import get_principal
from app.api.main import app
from app.db.models import DocumentVersion, ProjectDocument, ProjectMember, User
from tests.test_platform import new_project, order, receipt
from tests.test_workspace_process import create, result_data

BASE = '/api/workspace/procurement'


def test_partial_receipts_edit_cancel_and_lot_stock(client):
    pid = new_project(client)
    oid = order(client, pid).json()['id']
    rid = receipt(client, oid, '4.750').json()['receipts'][0]['id']
    result = create(client, 'results', result_data(pid, lot='OUT-1'))
    create(client, 'material-usages', dict(project_id=pid, receipt_id=rid, result_id=result['id'],
                                           quantity='1.125', unit='EA'))
    path = f'{BASE}/orders/{oid}'
    assert client.put(path, json={'quantity': '4.749', 'version': 1}).status_code == 409
    changed = client.put(path, json={'supplier':'다른 공급사', 'quantity': '5.005', 'version': 1}).json()
    assert changed['version'] == 2 and changed['remaining'] == '0.255'
    assert client.post(path + '/cancel', json={'version': 1}).status_code == 409
    assert client.post(path + '/cancel', json={'version': 2}).json()['status'] == 'cancelled'
    assert receipt(client, oid, '0.001', 'ANOTHER').status_code == 409
    assert client.get('/api/platform/overview').json()['purchase_count'] == 0
    assert client.get('/api/platform/purchases').json() == []
    detail = client.get(f'/api/platform/projects/{pid}').json()
    assert detail['purchases'] == []
    audit = next(a for a in detail['audit'] if a['action'] == 'purchase.cancelled')
    assert audit['details']['before']['quantity'] == '5.005'
    assert audit['details']['after']['status'] == 'cancelled'
    assert client.get(BASE+'/risks').json()['total'] == 0
    row = client.get(BASE+'/orders').json()['items'][0]
    assert row['status'] == 'cancelled' and row['remaining'] == '0.000'
    lot = client.get(BASE+'/material-history', params={'project_id':pid,'lot':'LOT-01'}).json()['items'][0]
    assert lot['supplier'] == '검증 공급사'
    assert lot['remaining'] == '3.625' and lot['usages'][0]['result_id'] == result['id']


def document(db, project_id, key, status):
    doc = ProjectDocument(project_id=project_id, title=key, category='drawing')
    db.add(doc)
    db.flush()
    ver = DocumentVersion(project_id=project_id, document_id=doc.id, revision=1, filename=key+'.pdf',
                          extension='pdf', storage_key=key, sha256=key*32, byte_size=1,
                          uploaded_by='검토자', review_status=status)
    db.add(ver)
    db.flush()
    return ver.id


def test_scoped_substitute_proposal_and_manager_review(client, db):
    pid, other = new_project(client), new_project(client, 'OTHER')
    draft = document(db, pid, 'AA', 'draft')
    foreign = document(db, other, 'BB', 'approved')
    approved = document(db, pid, 'CC', 'approved')
    for code in ('A', 'B', 'OFF'):
        assert client.post('/api/workspace/master/codes', json=dict(group='item', code=code, label=code,
                           specification=code+' mm', active=code!='OFF')).status_code == 201
    buyer = User(username='buyer-6', display_name='구매', role='buyer', password_hash='x')
    db.add(buyer)
    db.flush()
    db.add(ProjectMember(user_id=buyer.id, project_id=pid))
    db.flush()
    admin = app.dependency_overrides[get_principal]
    app.dependency_overrides[get_principal] = lambda: buyer
    body = dict(project_id=pid, original_code='A', candidate_code='B', spec_comparison='치수 차이 확인',
                evidence_document_version_id=approved)
    path = BASE+'/substitutes'
    for bad in ({'candidate_code':'A'}, {'candidate_code':'OFF'}, {'evidence_document_version_id':draft}):
        assert client.post(path, json=body|bad).status_code == 422
    assert client.post(path, json=body|{'project_id':other}).status_code == 403
    assert client.post(path, json=body|{'evidence_document_version_id':foreign}).status_code in (403, 404)
    choices = client.get(BASE+'/references/documents', params={'project_id':pid,'page_size':1}).json()
    assert choices['total'] == 1 and choices['items'][0]['id'] == approved
    created = client.post(path, json=body)
    assert created.status_code == 201, created.text
    row = created.json()
    review = dict(version=1, status='approved', review_note='치수 확인')
    assert client.put(f"{path}/{row['id']}", json=review).status_code == 403
    app.dependency_overrides[get_principal] = admin
    accepted = client.put(f"{path}/{row['id']}", json=review).json()
    assert accepted['reviewed_at'] and 'test-admin' in accepted['reviewer']
    assert client.put(f"{path}/{row['id']}", json=review).status_code == 409
    assert client.get(path).json()['items'][0]['candidate_spec'] == 'B mm'
    changed = client.put(f"{path}/{row['id']}", json=body | {'version':2, 'spec_comparison':'재검토'}).json()
    assert changed['status'] == 'proposed' and changed['reviewer'] is None and changed['reviewed_at'] is None
    version = db.get(DocumentVersion, approved)
    version.review_status = 'withdrawn'
    db.flush()
    assert client.put(f"{path}/{row['id']}", json=review | {'version':3}).status_code == 422
    app.dependency_overrides[get_principal] = lambda: buyer
    assert client.get(BASE+'/orders', params={'project_id':other}).status_code == 403
    assert client.get(BASE+'/material-history', params={'project_id':other}).status_code == 403
    buyer.role = 'viewer'
    db.flush()
    assert client.post(path, json=body).status_code == 403


def test_risks_project_scope_dates_supplier_and_synthetic(client, monkeypatch):
    from app.services import operations
    monkeypatch.setattr(operations, 'today', lambda: date(2026, 1, 11))
    first, second, syn = new_project(client), new_project(client, 'OTHER'), new_project(client, 'SYN', True)
    for pid in (first, second, syn):
        oid = order(client, pid, promised_on=None).json()['id']
        receipt(client, oid, '0.555')
    url = BASE+'/risks'
    assert client.get(url).json()['total'] == 2
    assert client.get(url, params={'include_synthetic':True}).json()['total'] == 3
    rows = client.get(url, params={'project_id':first,'supplier':'검증','start':'2026-01-10','end':'2026-01-10'}).json()
    assert rows['total'] == 1 and rows['items'][0]['remaining'] == '9.945'
    assert rows['items'][0]['promised_on'] is None
    assert rows['suppliers'] == [dict(supplier='검증 공급사', orders=1, synthetic_orders=0, orders_with_synthetic_receipts=0, completed=0,
                                     late_completed=0, overdue=1, missing_promises=1)]
    assert client.get(url, params={'page':99,'page_size':1}).json()['total'] == 2
    assert client.get(url, params={'start':'2026-01-11'}).json()['total'] == 0


def test_complete_order_cannot_drop_out_of_supplier_performance(client):
    pid = new_project(client)
    oid = order(client, pid).json()['id']
    receipt(client, oid, '10.500', received_on='2026-01-12')
    assert client.post(f'{BASE}/orders/{oid}/cancel', json={'version':1}).status_code == 409
    changes = [{'supplier':'다른 공급사','needed_on':'2026-01-14'},
               {'promised_on':'2026-01-16'}, {'quantity':'11'}]
    for change in changes:
        response = client.put(f'{BASE}/orders/{oid}', json={'version':1, **change})
        assert response.status_code == 409 and response.json()['error']['code'] == 'completed_order'
    data = client.get(BASE+'/risks', params={'risk':'지연 입고'}).json()
    assert data['total'] == 1 and data['suppliers'][0]['supplier'] == '검증 공급사'
    assert data['items'][0]['needed_on'] == '2026-01-10' and data['items'][0]['version'] == 1
    assert data['items'][0]['delay_days'] == 2
    assert data['suppliers'][0]['late_completed'] == data['suppliers'][0]['completed'] == 1


def test_supplier_synthetic_count_includes_orders_outside_evidence_page(client):
    syn, real = new_project(client, 'SYN6', True), new_project(client, 'REAL6')
    order(client, syn)
    order(client, real)
    path = BASE+'/risks'
    with_synthetic = client.get(path, params={'include_synthetic':True,'page_size':1}).json()
    assert [row['project_id'] for row in with_synthetic['items']] == [real]
    grouped = with_synthetic['suppliers'][0]
    assert grouped['orders'] == 2 and grouped['synthetic_orders'] == 1
    real_only = client.get(path, params={'page_size':1}).json()['suppliers'][0]
    assert real_only['orders'] == 1 and real_only['synthetic_orders'] == 0


def test_receiving_after_concurrent_cancellation_refreshes_cached_order(engine):
    from app.api.workspace.procurement_contracts import Version
    from app.db.models import OperationAudit, Project, PurchaseOrder
    from app.services import operations
    from app.services.quotes import QuoteError
    from app.services.workspace.procurement import change_order

    with Session(engine) as db, db.begin():
        p = Project(project_code='T6-CACHED', name='경합', customer='검증', industry='자동차')
        db.add(p)
        db.flush()
        row = PurchaseOrder(project_id=p.id, reference='PO-T6', material='모터', supplier='공급사',
                            quantity=1, unit='EA', ordered_on=date(2026,1,1),
                            needed_on=date(2026,1,4), recorded_by='검증')
        db.add(row)
        db.flush()
        pid, oid = p.id, row.id
    try:
        with Session(engine) as receiving, Session(engine) as cancelling:
            cached = receiving.get(PurchaseOrder, oid)
            assert cached.status == 'active'
            with cancelling.begin():
                cancelling.info['principal'] = User(role='admin', display_name='검증', username='t6')
                change_order(cancelling, oid, Version(version=1), cancel=True)
            with pytest.raises(QuoteError) as error:
                operations.receive(receiving, oid, {'quantity':1,'received_on':date(2026,1,2)})
            assert error.value.code == 'cancelled_order'
    finally:
        with engine.begin() as conn:
            conn.execute(delete(OperationAudit).where(OperationAudit.project_id==pid))
            conn.execute(delete(PurchaseOrder).where(PurchaseOrder.id==oid))
            conn.execute(delete(Project).where(Project.id==pid))


def test_synthetic_document_retention_rolls_back_substitute_reset(client, db):
    from app.db.workspace_models import MaterialSubstitute, SYNTHETIC_RESET_MODELS
    from app.synth.generate import load_synthetic
    pid = new_project(client, 'SYN6', True)
    doc = document(db, pid, 'SS', 'approved')
    for code in ('A', 'B'):
        client.post('/api/workspace/master/codes', json=dict(group='item', code=code, label=code))
    response = client.post(BASE+'/substitutes', json=dict(project_id=pid, original_code='A',
                           candidate_code='B', spec_comparison='점검', evidence_document_version_id=doc))
    assert response.status_code == 201, response.text
    assert client.get(BASE+'/substitutes').json()['total'] == 0
    assert client.get(BASE+'/substitutes', params={'include_synthetic':True}).json()['total'] == 1
    assert MaterialSubstitute in SYNTHETIC_RESET_MODELS
    with pytest.raises(IntegrityError), db.begin_nested():
        load_synthetic(db, replace=True, count=1)
    assert db.scalar(select(MaterialSubstitute.id).where(MaterialSubstitute.project_id == pid))
    assert db.get(DocumentVersion, doc) is not None


def test_risk_priority_and_summary_cover_all_pages_before_risk_filter(client, monkeypatch):
    from app.services import operations
    monkeypatch.setattr(operations, 'today', lambda: date(2026, 1, 11))
    pid = new_project(client)
    expected = order(client, pid, reference='PO-EXPECTED', needed_on='2026-01-15', promised_on='2026-01-18').json()['id']
    newer = order(client, pid, reference='PO-LATE-NEW', needed_on='2026-01-10').json()['id']
    older = order(client, pid, reference='PO-LATE-OLD', needed_on='2026-01-08').json()['id']
    order(client, pid, reference='PO-UNKNOWN', needed_on='2026-01-20', promised_on=None)
    query = dict(project_id=pid, page_size=1)
    first = client.get(BASE+'/risks', params=query).json()
    assert first['items'][0]['id'] == older
    assert first['summary'] == dict(total=4, overdue=2, expected=1, unknown=1)
    second = client.get(BASE+'/risks', params=query | {'page': 2}).json()
    assert second['items'][0]['id'] == newer
    filtered = client.get(BASE+'/risks', params=query | {'risk': '지연 예상'}).json()
    assert filtered['total'] == 1 and filtered['items'][0]['id'] == expected
    assert filtered['summary'] == first['summary']
    scoped = client.get(BASE+'/risks', params=query | {'start': '2026-01-15'}).json()
    assert scoped['summary'] == dict(total=2, overdue=0, expected=1, unknown=1)
