import csv
from io import BytesIO, StringIO

import pytest
from openpyxl import load_workbook

from app.api.access import get_principal
from app.api.main import app
from app.db.models import ProjectMember, PurchaseOrder, User
from tests.test_documents import approve, complete, upload
from tests.test_documents import storage as document_storage  # noqa: F401
from tests.test_platform import fat, new_project, order, receipt
from tests.test_workspace_process import create, result_data

BASE = '/api/workspace/data'


def restrict(db, pid):
    user = User(username='data-viewer', display_name='조회', role='viewer', password_hash='x')
    db.add(user)
    db.flush()
    db.add(ProjectMember(user_id=user.id, project_id=pid))
    db.flush()
    app.dependency_overrides[get_principal] = lambda: user


def test_spreadsheet_strings():
    from app.services.workspace.data import spreadsheet_text

    for value in ['=1+1', ' +2', '\t-1', '\r\n@SUM(1)', '\u200b=1', '\x01=1']:
        assert spreadsheet_text(value).startswith("'")
    assert spreadsheet_text('모터') == '모터'


def test_download_scope_precision_fields_and_count(client, db):
    pid, other = new_project(client), new_project(client, 'OTHER')
    for n in range(3):
        assert order(client, pid, reference=f'PO{n}', material=' =2+2').status_code == 201
    from sqlalchemy import update

    # Legacy imports can contain leading whitespace that the interactive form trims.
    db.execute(update(PurchaseOrder).where(PurchaseOrder.project_id == pid).values(material=' =2+2'))
    order(client, other, material='비공개')
    restrict(db, pid)
    body = {'area': 'purchases', 'fields': ['material', 'quantity', 'ordered_on'], 'format': 'csv'}
    preview = client.get(BASE + '/preview', params={'area': 'purchases', 'page_size': 1}).json()
    assert preview['total'] == 3 and len(preview['items']) == 1
    res = client.post(BASE + '/exports', json=body)
    assert res.status_code == 200, res.text
    rows = list(csv.reader(StringIO(res.content.decode('utf-8-sig'))))
    assert rows[-4:] == [body['fields']] + [["' =2+2", '10.500', '2026-01-01']] * 3
    assert '비공개' not in res.text and '가상 제외' in res.content.decode('utf-8-sig')
    book = load_workbook(BytesIO(client.post(BASE + '/exports', json=body | {'format': 'xlsx'}).content))
    data = book['데이터']
    assert data['A2'].data_type == 's' and data['B2'].value == 10.5 and data['C2'].is_date
    assert data.max_row == 4
    for extra in (
        {'fields': ['actual_cost']},
        {'fields': []},
        {'area': 'quotes'},
        {'end': '2020-01-01', 'start': '2021-01-01'},
    ):
        assert client.post(BASE + '/exports', json=body | extra).status_code == 422
    assert client.post(BASE + '/exports', json=body | {'project_id': other}).status_code == 403
    assert client.get('/api/quotes').status_code == 403


def test_export_ceiling(client, db):
    from sqlalchemy import text

    pid = new_project(client)
    db.execute(
        text("""INSERT INTO purchase_order(project_id,reference,material,supplier,quantity,unit,ordered_on,
        needed_on,recorded_by) SELECT :pid,'R'||i,'m','s',1,'EA',current_date,current_date,'test'
        FROM generate_series(1,10001) AS i"""),
        {'pid': pid},
    )
    body = {'area': 'purchases', 'fields': ['id'], 'format': 'csv', 'project_id': pid}
    assert client.post(BASE + '/exports', json=body).status_code == 422


@pytest.mark.usefixtures('document_storage')
def test_search_lot_and_current_approval(client, db):
    pid, other = new_project(client), new_project(client, 'OTHER')
    for p in [pid, other]:
        oid = order(client, p).json()['id']
        rid = receipt(client, oid, '4.5').json()['receipts'][0]['id']
        result = create(client, 'results', result_data(p, lot='OUT', part_code='MOTOR'))
        create(
            client,
            'material-usages',
            {'project_id': p, 'receipt_id': rid, 'result_id': result['id'], 'quantity': '1', 'unit': 'EA'},
        )
        assert fat(client, p, product_code='MOTOR').status_code == 201
    version = upload(client, pid, b'ACOS motor').json()['version']
    complete(db, version['id'])
    query = {'q': 'ACOS motor', 'include_synthetic': True, 'kind': 'document'}
    assert client.get(BASE + '/search', params=query).json()['total'] == 0
    run = approve(client, version['id'])
    hits = client.get(BASE + '/search', params=query).json()['items']
    assert len(hits) == 1 and 'version_id=' in hits[0]['href'] and 'ACOS motor' in hits[0]['description']
    assert (
        client.post(
            f'/api/library/versions/{version["id"]}/review',
            json={'action': 'withdraw', 'run_id': run, 'comment': '철회'},
        ).status_code
        == 200
    )
    assert client.get(BASE + '/search', params=query).json()['total'] == 0
    for suffix in ('', '/package', '/original'):
        assert (
            client.get(f'/api/library/versions/{version["id"]}{suffix}?approved_only=true').status_code == 409
        )
    assert client.get(f'/api/library/versions/{version["id"]}/original').status_code == 200
    restrict(db, pid)
    res = client.get(BASE + '/search', params={'lot': 'LOT-01'}).json()
    assert {r['kind'] for r in res['items']} == {'receipt', 'usage', 'process', 'fat'}
    assert all(r['project_id'] == pid for r in res['items'])
    assert client.get(BASE + '/search', params={'project_id': other}).status_code == 403


def test_series_truth_and_missing(client):
    pid = new_project(client)
    order(client, pid, promised_on=None)
    params = {'area': 'purchases', 'metric': 'promise_days', 'aggregation': 'month'}
    report = client.get(BASE + '/series', params=params).json()
    assert report['points'] == [{'label': '2026-01-01', 'value': None}]
    assert report['missing_count'] == report['total'] == 1
    truth = client.get(BASE + '/training').json()['items'][0]
    assert not truth['learnable'] and not truth['has_actual_cost'] and not truth['has_actual_days']


def test_export_snapshot_matches_preview_and_rejects_concurrent_edit(client, db):
    pid = new_project(client)
    oid = order(client, pid).json()['id']
    filters = {'area': 'purchases', 'project_id': pid}
    preview = client.get(BASE + '/preview', params=filters).json()
    body = filters | {'fields': ['id', 'quantity'], 'format': 'csv', 'snapshot': preview['snapshot']}
    assert client.post(BASE + '/exports', json=body).status_code == 200
    db.get(PurchaseOrder, oid).quantity = 2
    db.flush()
    assert client.post(BASE + '/exports', json=body).status_code == 409


def test_sources_and_missing_training_only_real_by_default(client):
    p = new_project(client)
    new_project(client, 'VIRT', True)
    items = client.get(BASE + '/sources').json()['items']
    assert len(items) == 1 and items[0]['id'] == p and items[0]['versions'] == 0
    params = {'include_synthetic': True, 'status': 'unfinished'}
    data = client.get(BASE + '/training', params=params).json()
    assert data['cost_missing'] == data['days_missing'] == data['total'] == 2
    assert data['paired_truth'] == data['learnable_count'] == 0


def test_export_limit_inclusive_and_synthetic_label(client, db):
    from sqlalchemy import text

    p = new_project(client, 'VIRT', True)
    db.execute(
        text("""INSERT INTO fat_result(project_id,is_synthetic,item_code,standard,tested_on,result,issue,action,recorded_by)
      SELECT :pid,true,'T','규격',current_date,'PASS','','','검사' FROM generate_series(1,10000)"""),
        {'pid': p},
    )
    params = {'area': 'fat', 'fields': ['tested_on', 'is_synthetic'], 'format': 'csv'}
    assert client.get(BASE + '/preview', params={'area': 'fat'}).json()['total'] == 0
    res = client.post(BASE + '/exports', json=params | {'include_synthetic': True})
    rows = list(csv.reader(StringIO(res.content.decode('utf-8-sig'))))
    assert ['가상 행', '10000'] in rows and ['가상 조회 조건', '가상 포함'] in rows
    assert len(rows[rows.index(params['fields']) + 1 :]) == 10000


def test_visualization_and_process_export_keep_numeric_zero(client):
    pid = new_project(client)
    create(client, 'results', result_data(pid, hours=0, quantity='1.125'))
    series = client.get(
        BASE + '/series', params={'area': 'process', 'metric': 'actual_hours', 'aggregation': 'week'}
    ).json()
    assert (
        series['total'] == 1
        and series['missing_count'] == 0
        and series['points'] == [{'label': '2026-11-30', 'value': 0}]
    )
    assert (
        client.get(BASE + '/series', params={'area': 'process', 'metric': 'failure_rate'}).status_code == 422
    )
    data = client.post(
        BASE + '/exports',
        json={
            'area': 'process',
            'project_id': pid,
            'fields': ['hours', 'quantity', 'started_at'],
            'format': 'xlsx',
        },
    )
    cells = load_workbook(BytesIO(data.content)).active
    assert cells['A2'].data_type == 'n' and cells['A2'].value == 0
    assert cells['B2'].value == 1.125 and cells['C2'].value.hour == 12


def test_manual_training_optout_never_uses_synthetic_rows(client, db):
    from app.synth.generate import load_synthetic

    load_synthetic(db, count=30)
    assert client.get(BASE + '/training').json()['total'] == 0
    sample = client.get(BASE + '/training', params={'include_synthetic': True, 'status': 'done'}).json()
    assert sample['learnable_count'] == sample['paired_truth'] == 30
    assert client.post('/api/models/train', json={'include_synthetic': False}).status_code == 409
    assert client.get('/api/models').json() == []


def test_receipt_source_links_resolve_one_exact_receipt_with_same_lot(client, db):
    from urllib.parse import parse_qs, urlsplit

    pid, other = new_project(client), new_project(client, 'OTHER')
    for p in (pid, other):
        order_id = order(client, p).json()['id']
        for i in range(3):
            receipt(client, order_id, '1', ref=f'R-{i}', lot='SAME')
    restrict(db, pid)
    result = client.get(
        BASE + '/search', params={'kind': 'receipt', 'lot': 'SAME', 'page_size': 1, 'page': 3}
    ).json()
    assert result['total'] == 3
    hit = result['items'][0]
    q = parse_qs(urlsplit(hit['href']).query)
    assert q['receipt_id'] == [str(hit['id'])]
    detail = client.get(
        '/api/workspace/procurement/material-history',
        params={k: v[0] for k, v in q.items()} | {'page_size': 1},
    ).json()
    assert detail['total'] == 1 and detail['items'][0]['id'] == hit['id']


def test_source_summary_covers_all_pages_and_prioritizes_failed_projects(client, db):
    first = new_project(client, 'REVIEW')
    second = new_project(client, 'FAILED')
    one = upload(client, first, b'review source').json()['version']
    complete(db, one['id'])
    two = upload(client, second, b'failed source').json()['version']
    run = complete(db, two['id'])
    run.status = 'failed'
    db.flush()
    response = client.get(BASE + '/sources', params={'page_size': 1}).json()
    assert response['total'] == 2 and len(response['items']) == 1
    assert response['items'][0]['id'] == second
    assert response['summary'] == {'versions': 2, 'awaiting_review': 1, 'failed': 1, 'batches': 0}
    next_page = client.get(BASE + '/sources', params={'page_size': 1, 'page': 2}).json()
    assert next_page['summary'] == response['summary']
    assert next_page['items'][0]['id'] == first
    selected = client.get(BASE + '/sources', params={'project_id': first}).json()
    assert selected['summary']['versions'] == selected['summary']['awaiting_review'] == 1
    assert selected['summary']['failed'] == 0
    assert selected['items'][0]['categories'][0]['category'] == '설계·BOM'
    assert selected['items'][0]['categories'][0]['awaiting_review'] == 1
    queue = client.get(BASE + '/document-queue', params={'category': '설계·BOM'}).json()
    assert queue['total'] == 1 and queue['items'][0]['id'] == one['id']
    failed = client.get(BASE + '/document-queue', params={'processing': 'failed'}).json()
    assert failed['total'] == 1 and failed['items'][0]['project_id'] == second
    assert client.get(BASE + '/document-queue', params={'category': 'FAT·품질'}).json()['total'] == 0
    restrict(db, first)
    assert client.get(BASE + '/document-queue', params={'processing': 'failed'}).json()['total'] == 0



def test_training_readiness_filters_before_paging_and_distinguishes_zero(client, db):
    from sqlalchemy import select
    from app.db.models import Settlement
    from app.synth.generate import load_synthetic

    load_synthetic(db, count=30)
    settlements = list(db.scalars(select(Settlement).order_by(Settlement.id).limit(2)))
    settlements[0].actual_cost = 0
    settlements[1].actual_days = None
    db.flush()
    params = {'include_synthetic': True, 'readiness': 'needs_review', 'page_size': 1}
    report = client.get(BASE + '/training', params=params).json()
    assert report['total'] == 2 and len(report['items']) == 1
    assert report['candidate_count'] == 30 and report['learnable_count'] == 28
    assert report['cost_missing'] == 0 and report['days_missing'] == 1
    other = client.get(BASE + '/training', params=params | {'page': 2}).json()
    by_id = {row['id']: row for row in report['items'] + other['items']}
    zero = by_id[settlements[0].project_id]
    assert zero['has_actual_cost'] and not zero['cost_usable']
    missing = by_id[settlements[1].project_id]
    assert not missing['has_actual_days'] and not missing['days_usable']
    ready = client.get(BASE + '/training', params=params | {'readiness': 'ready'}).json()
    assert ready['total'] == 28 and ready['items'][0]['learnable']
    assert ready['candidate_count'] == 30
    assert client.get(BASE + '/training', params={'readiness': 'ready'}).json()['total'] == 0
    restrict(db, settlements[0].project_id)
    assert client.get(BASE + '/training', params=params).status_code == 403


def test_semantic_demo_search_scopes_sources_and_paginates(client,db,document_storage,monkeypatch):
    from app.documents import intelligence
    pid=new_project(client,'SAMPLE-LIBRARY-TEST',synthetic=True)
    other=new_project(client,'OTHER-LIBRARY-TEST')
    v=upload(client,pid,content=b'motor specification').json()['version']['id']
    complete(db,v);approve(client,v)
    draft=upload(client,pid,content=b'unapproved scan',filename='draft.txt').json()['version']['id'];complete(db,draft)
    another=upload(client,other,content=b'private other project').json()['version']['id'];complete(db,another);approve(client,another)
    observed=[]
    def rank(query,records):
        observed.extend(records)
        return [r | {'text':r['content'],'score':.75} for r in records]
    monkeypatch.setattr(intelligence,'rank',rank)
    url=BASE+'/search'
    params={'mode':'semantic','kind':'document','q':'lifting equipment','sample_only':True,'include_synthetic':True,'page_size':1}
    response=client.get(url,params=params)
    assert response.status_code==200,response.text
    payload=response.json()
    assert payload['total']==1 and payload['items'][0]['score']==.75
    assert payload['items'][0]['source_filename']=='bom.txt'
    assert payload['items'][0]['source_location']
    assert observed[0]['target']==v and len(observed)==1
    assert client.get(url,params=params|{'page':2}).json()['items']==[]
    assert client.get(url,params=params|{'include_synthetic':False}).json()['total']==0
    assert client.get(url,params=params|{'q':'x'}).status_code==422
    assert client.get(url,params=params|{'kind':'process'}).status_code==422
    catalog=client.get(BASE+'/demo-projects').json()['items']
    assert len(catalog)==1 and catalog[0]['documents']==2 and catalog[0]['searchable']==1 and catalog[0]['review']==1
    restrict(db,other)
    observed.clear()
    assert client.get(url,params=params).json()['total']==0
    assert not observed
    assert client.get(BASE+'/demo-projects').json()['items']==[]
