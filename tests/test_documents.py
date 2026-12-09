import asyncio
import io
import json
from datetime import date

import pytest
from sqlalchemy import select, delete
from sqlalchemy.orm import Session

from app import config
from app.api.access import get_principal
from app.api.main import app
from app.db.models import Project, ProjectCodeIssued, ProjectCodeCounter, ProjectDocument, DocumentVersion, DocumentRun, DocumentElement, DocumentReview, OperationAudit, User, ProjectMember
from app.documents.extract import extract


@pytest.fixture
def storage(tmp_path, monkeypatch):
    monkeypatch.setattr(config, 'DOCUMENT_DIR', tmp_path/'documents')
    return config.DOCUMENT_DIR


def project(client, code='DOC-TEST'):
    r=client.post('/api/platform/projects', json={'project_code':code,'name':'문서 시험','customer':'가상','industry':'기타','is_synthetic':True,'recorded_by':'테스트'})
    assert r.status_code==201,r.text
    return r.json()['id']


def upload(client,pid,content=b'ACOS motor quantity 4',filename='bom.txt',doc=None):
    data={'title':'시험 BOM','category':'설계·BOM'}
    if doc:data['document_id']=str(doc)
    return client.post(f'/api/library/projects/{pid}/documents',data=data,files={'file':(filename,content)})


def complete(db,version_id):
    v=db.get(DocumentVersion,version_id)
    r=db.scalar(select(DocumentRun).where(DocumentRun.version_id==v.id).order_by(DocumentRun.id.desc()))
    out=extract(config.DOCUMENT_DIR/v.storage_key,v.extension)
    r.status='ready';r.warnings=out['warnings']
    for i,e in enumerate(out['elements'],1):
        db.add(DocumentElement(project_id=v.project_id,run_id=r.id,ordinal=i,kind=e['kind'],location=e['location'],original_text=e['text'],is_synthetic=True))
    db.flush()
    return r


def approve(client,v):
    d=client.get(f'/api/library/versions/{v}').json()
    for e in d['elements']:
        r=client.put(f'/api/library/versions/{v}/elements/{e["id"]}',json={'text':e['text'],'checked':True,'edit_version':e['edit_version']})
        assert r.status_code==200,r.text
    r=client.post(f'/api/library/versions/{v}/review',json={'action':'approve','run_id':d['run']['id'],'comment':'원본 대조 확인'})
    assert r.status_code==200,r.text
    return d['run']['id']


def test_revision_approval_search_withdrawal_and_original(client,db,storage):
    pid=project(client)
    a=upload(client,pid).json()['version'];v1=a['id'];doc=a['document_id']
    assert client.get(f'/api/library/versions/{v1}/original').content==b'ACOS motor quantity 4'
    assert len(list(storage.rglob('*.txt')))==1
    duplicate=upload(client,pid).json()
    assert duplicate['duplicate'] and duplicate['version']['id']==v1
    run=complete(db,v1)
    assert client.get(f'/api/library/projects/{pid}/search?q=motor').json()['hits']==[]
    assert client.post(f'/api/library/versions/{v1}/review',json={'action':'approve','run_id':run.id,'comment':'승인'}).status_code==409
    assert client.get(f'/api/library/versions/{v1}/package').status_code==409
    approve(client,v1)
    pack=client.get(f'/api/library/versions/{v1}/package').json()
    assert pack['schema']=='acos.ai-ready.v1' and pack['elements'][0]['checked']
    assert 'storage_key' not in json.dumps(pack)
    hit=client.get(f'/api/library/projects/{pid}/search?q=motor').json()['hits'][0]
    assert hit['version_id']==v1 and hit['location']['block']==1
    assert client.post(f'/api/library/versions/{v1}/retry').status_code==409
    v2=upload(client,pid,b'ACOS motor quantity 8',doc=doc).json()['version']['id']
    complete(db,v2)
    assert client.get(f'/api/library/projects/{pid}/search?q=motor').json()['hits'][0]['version_id']==v1
    run2=approve(client,v2)
    assert client.get(f'/api/library/projects/{pid}/search?q=motor').json()['hits'][0]['version_id']==v2
    assert client.get(f'/api/library/versions/{v1}/original').content.endswith(b'4')
    assert client.post(f'/api/library/versions/{v2}/review',json={'action':'withdraw','run_id':run2,'comment':'잘못된 기준 확인'}).status_code==200
    assert client.get(f'/api/library/projects/{pid}/search?q=motor').json()['hits']==[]
    # Withdrawal must not resurrect an old approved version.
    assert client.get(f'/api/library/projects/{pid}/documents').json()['summary']['approved_current']==0


def test_review_permissions_stale_edits_and_project_isolation(client,db,storage):
    a,b=project(client,'DOC-A'),project(client,'DOC-B')
    v=upload(client,a).json()['version']['id'];complete(db,v)
    d=client.get(f'/api/library/versions/{v}').json();e=d['elements'][0]
    edit={'text':'corrected motor 5','checked':True,'edit_version':0}
    assert client.put(f'/api/library/versions/{v}/elements/{e["id"]}',json=edit).status_code==200
    assert client.put(f'/api/library/versions/{v}/elements/{e["id"]}',json=edit).status_code==409
    doc=d['document_id']
    assert upload(client,b,b'new',doc=doc).status_code==404
    db.info.clear()
    u=User(username='docbuyer',display_name='문서구매',password_hash='not-used',role='buyer',active=True)
    db.add(u);db.flush();db.add(ProjectMember(user_id=u.id,project_id=a));db.flush()
    app.dependency_overrides[get_principal]=lambda:u
    assert client.get(f'/api/library/versions/{v}').status_code==200
    assert client.post(f'/api/library/versions/{v}/review',json={'action':'approve','run_id':d['run']['id'],'comment':'불가'}).status_code==403
    assert client.get(f'/api/library/projects/{b}/documents').status_code==403
    other=User(id=u.id,username='docviewer',display_name='조회',password_hash='',role='viewer',active=True)
    app.dependency_overrides[get_principal]=lambda:other
    assert upload(client,a,b'viewer write').status_code==403
    db.info.clear()
    db.execute(delete(ProjectMember).where(ProjectMember.user_id==u.id));db.flush()
    assert client.get(f'/api/library/versions/{v}/original').status_code==404
    assert client.get(f'/api/library/versions/{v}').status_code==404


def test_invalid_files_limits_retries_and_integrity(client,db,storage):
    pid=project(client)
    assert upload(client,pid,b'<script>',filename='test.html').status_code==400
    assert upload(client,pid,b'',filename='empty.txt').status_code==413
    assert upload(client,pid,b'x'*(20*1024*1024+1)).status_code==413
    res=upload(client,pid,b'invalid pdf','../../report.pdf').json()['version']
    assert res['filename']=='report.pdf'
    v=db.get(DocumentVersion,res['id']);run=db.scalar(select(DocumentRun).where(DocumentRun.version_id==v.id))
    assert client.post(f'/api/library/versions/{v.id}/retry').status_code==409
    run.status='failed';run.error='시험 실패';db.flush()
    assert client.post(f'/api/library/versions/{v.id}/retry').status_code==200
    assert len(client.get(f'/api/library/versions/{v.id}').json()['runs'])==2
    (storage/v.storage_key).write_bytes(b'tampered')
    assert client.get(f'/api/library/versions/{v.id}/original').status_code==409


def test_xlsx_formula_hidden_sheet_and_locations(tmp_path):
    from openpyxl import Workbook
    wb=Workbook();ws=wb.active;ws.title='BOM';ws.append(['부품번호','수량','금액']);ws.append(['M-001',4,'=B2*100'])
    wb.create_sheet('HIDDEN').sheet_state='hidden'
    path=tmp_path/'bom.xlsx';wb.save(path)
    result=extract(path,'.xlsx')
    row=result['elements'][1]
    assert row['location']['sheet']=='BOM' and row['location']['row']==2
    assert row['location']['cells'][2]['formula']=='=B2*100'
    assert row['location']['cells'][2]['cached_value'] is None
    assert any('숨김' in w for w in result['warnings'])
    assert '=B2*100' in row['text']


def test_pdf_text_page_and_scanned_rejection(tmp_path):
    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject,NameObject,DictionaryObject
    w=PdfWriter();page=w.add_blank_page(600,800)
    font=DictionaryObject({NameObject('/Type'):NameObject('/Font'),NameObject('/Subtype'):NameObject('/Type1'),NameObject('/BaseFont'):NameObject('/Helvetica')})
    page[NameObject('/Resources')]=DictionaryObject({NameObject('/Font'):DictionaryObject({NameObject('/F1'):w._add_object(font)})})
    stream=DecodedStreamObject();stream.set_data(b'BT /F1 12 Tf 50 700 Td (ACOS motor standard 4) Tj ET')
    page[NameObject('/Contents')]=w._add_object(stream)
    path=tmp_path/'text.pdf';w.write(path)
    result=extract(path,'.pdf');assert result['elements'][0]['location']=={'page':1}
    assert 'ACOS motor standard 4' in result['elements'][0]['text']
    w=PdfWriter();w.add_blank_page(600,800);w.write(path)
    with pytest.raises(ValueError,match='OCR'):extract(path,'.pdf')


def test_docx_safe_parse_and_extraction_budget(tmp_path):
    import zipfile
    path=tmp_path/'text.docx'
    with zipfile.ZipFile(path,'w') as z:
        z.writestr('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>요구 사양</w:t></w:r></w:p></w:body></w:document>')
    out=extract(path,'.docx');assert out['elements'][0]['text']=='요구 사양'
    path=tmp_path/'big.txt';path.write_text(('a'*1000+'\n\n')*1001)
    with pytest.raises(ValueError,match='추출 범위 초과'):extract(path,'.txt')


def test_auto_project_codes_concurrency_and_nonreuse(engine):
    from concurrent.futures import ThreadPoolExecutor
    from app.services.operations import create_project
    codes=[];ids=[]
    def create(_):
        with Session(engine) as s,s.begin():
            p=create_project(s,{'project_code':None,'name':'코드 발급 시험','customer':'가상','industry':'기타','is_synthetic':True,'recorded_by':'테스트'})
            return p
    try:
        with ThreadPoolExecutor(max_workers=4) as pool:
            rows=list(pool.map(create,range(4)))
        ids=[p['id'] for p in rows];codes=[p['project_code'] for p in rows]
        assert len(set(codes))==4 and all(c.startswith(f'ACOS-{date.today().year}-') for c in codes)
        with Session(engine) as s,s.begin():
            s.execute(delete(OperationAudit).where(OperationAudit.project_id.in_(ids)))
            s.execute(delete(Project).where(Project.id.in_(ids)))
        row=create(0);ids.append(row['id']);codes.append(row['project_code'])
        assert row['project_code'] not in codes[:-1]
    finally:
        with Session(engine) as s,s.begin():
            s.execute(delete(OperationAudit).where(OperationAudit.project_id.in_(ids)))
            s.execute(delete(Project).where(Project.id.in_(ids)))
            s.execute(delete(ProjectCodeIssued).where(ProjectCodeIssued.code.in_(codes)))


def test_background_worker_persists_results(engine,storage,monkeypatch):
    import hashlib
    from app.documents import worker
    monkeypatch.setattr(worker,'get_engine',lambda:engine)
    storage.mkdir(parents=True);content=b'ACOS worker test';(storage/'worker.txt').write_bytes(content)
    with Session(engine) as s,s.begin():
        p=Project(project_code='WORKER-TEST',name='worker',customer='test',industry='기타',is_synthetic=True);s.add(p);s.flush();pid=p.id
        doc=ProjectDocument(project_id=pid,title='worker',category='기타',is_synthetic=True);s.add(doc);s.flush()
        v=DocumentVersion(project_id=pid,document_id=doc.id,revision=1,filename='worker.txt',extension='.txt',storage_key='worker.txt',sha256=hashlib.sha256(content).hexdigest(),byte_size=len(content),uploaded_by='test',is_synthetic=True);s.add(v);s.flush()
        r=DocumentRun(project_id=pid,version_id=v.id,is_synthetic=True);s.add(r);s.flush();rid=r.id
    try:
        assert asyncio.run(worker.process_one())
        with Session(engine) as s:
            assert s.get(DocumentRun,rid).status=='ready'
            assert s.scalar(select(DocumentElement).where(DocumentElement.run_id==rid)).original_text==content.decode()
    finally:
        with Session(engine) as s,s.begin():
            for model in [DocumentElement,DocumentReview,DocumentRun,DocumentVersion,ProjectDocument]:
                s.execute(delete(model).where(model.project_id==pid))
            s.execute(delete(Project).where(Project.id==pid))


def test_semantic_search_only_uses_checked_current_content(client,db,storage,monkeypatch):
    from app.documents import intelligence
    pid=project(client)
    v=upload(client,pid).json()['version']['id']
    complete(db,v)
    observed=[]
    def rank(query,records):
        observed.extend(records)
        return [dict(r, text=r['content'], score=.7) for r in records]
    monkeypatch.setattr(intelligence,'rank',rank)
    url=f'/api/library/projects/{pid}/search?q=drive&mode=semantic'
    assert client.get(url).json()['hits']==[]
    approve(client,v)
    response=client.get(url)
    assert response.status_code==200,response.text
    assert observed[0]['version_id']==v
    assert 'motor' in observed[0]['content']
    run=client.get(f'/api/library/versions/{v}').json()['run']['id']
    client.post(f'/api/library/versions/{v}/review',json={'action':'withdraw','run_id':run,'comment':'철회'})
    observed.clear()
    assert client.get(url).json()['hits']==[]
    assert observed==[]


def test_content_classification_requires_fresh_unapproved_document(client,db,storage,monkeypatch):
    from app.documents import intelligence
    monkeypatch.setattr(intelligence,'classify',lambda text: {'candidates':[{'category':'설계·BOM','score':.5,'evidence':text}], 'sampled_chunks':1,'total_chunks':1,'notice':'test'})
    pid=project(client); v=upload(client,pid).json()['version']['id']
    assert client.post(f'/api/library/versions/{v}/classify').status_code==409
    complete(db,v)
    result=client.post(f'/api/library/versions/{v}/classify').json()
    body={'category':'설계·BOM','previous_category':result['category'],'run_id':result['run_id'],'content_hash':result['content_hash']}
    bad=client.put(f'/api/library/versions/{v}/category',json=body|{'content_hash':'stale'})
    assert bad.status_code==409
    assert client.put(f'/api/library/versions/{v}/category',json=body).status_code==200
    assert client.get(f'/api/library/versions/{v}').json()['category']=='설계·BOM'
    approve(client,v)
    assert client.put(f'/api/library/versions/{v}/category',json=body|{'previous_category':'설계·BOM'}).status_code==409


def test_scanned_pdf_and_image_use_local_ocr(tmp_path,monkeypatch):
    from app.documents import ocr
    from pypdf import PdfWriter
    monkeypatch.setattr(ocr,'recognize',lambda path,page=None:'ACOS OCR MOTOR 500 KG')
    path=tmp_path/'scan.pdf';writer=PdfWriter();writer.add_blank_page(500,700);writer.write(path)
    result=extract(path,'.pdf')
    assert result['elements'][0]['location']=={'page':1,'ocr':True}
    assert '500 KG' in result['elements'][0]['text']
    assert result['warnings']
    result=extract(tmp_path/'image.png','.png')
    assert result['elements'][0]['location']['ocr'] is True


def test_document_ai_respects_project_and_role_permissions(client,db,storage,monkeypatch):
    from app.api.main import app
    from app.api.access import get_principal
    from app.db.models import User,ProjectMember
    from app.documents import intelligence
    pid=project(client);v=upload(client,pid).json()['version']['id'];complete(db,v);approve(client,v)
    user=User(username='document-ai-viewer',display_name='viewer',password_hash='x',role='viewer',active=True)
    db.add(user);db.flush()
    app.dependency_overrides[get_principal]=lambda:user
    monkeypatch.setattr(intelligence,'rank',lambda query,records: records)
    url=f'/api/library/projects/{pid}/search?q=motor&mode=semantic'
    assert client.get(url).status_code==403
    assert client.post(f'/api/library/versions/{v}/classify').status_code==403
    db.add(ProjectMember(user_id=user.id,project_id=pid));db.flush()
    assert client.get(url).status_code==200
    assert client.post(f'/api/library/versions/{v}/classify').status_code==403


def test_semantic_rank_matches_mass_units_and_preserves_source(monkeypatch):
    import numpy as np
    from app.documents import intelligence
    monkeypatch.setattr(intelligence,'encode',lambda texts: np.ones((len(texts),1))*.8)
    records=[{'element_id':1,'content':'운반 하중 500kg','source':'a'},
             {'element_id':2,'content':'운반 하중 2000kg','source':'b'}]
    assert intelligence.rank('500kg 운반',records)[0]['element_id']==1
    result=intelligence.rank('2톤 운반',records)
    assert result[0]['element_id']==2
    assert result[0]['source']=='b' and result[0]['text']=='운반 하중 2000kg'
