"""Project-scoped original files, immutable revisions, extraction review and approved search."""
import hashlib
import uuid
from datetime import date
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import config
from app.documents import storage
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool
from app.api.dependencies import get_db
from app.db.models import ProjectDocument, DocumentVersion, DocumentRun, DocumentElement, DocumentReview
from app.services import auth, operations
from app.services.quotes import QuoteError

router = APIRouter(prefix='/api/library', tags=['프로젝트 자료실'])
DB = Depends(get_db, scope='function')
CATEGORIES = ['고객 요구사항','견적·계약','설계·BOM','구매·조달','제작·조립','FAT·품질','설치·인수','정산·회고','기타']
EXTENSIONS = {'.pdf','.xlsx','.xls','.docx','.txt','.csv','.png','.jpg','.jpeg','.dwg','.dxf','.step','.stp'}
MAX_BYTES = 20 * 1024 * 1024


def writable(db, approve=False):
    user = db.info.get('principal')
    roles = {'admin','manager'} if approve else {'admin','manager','estimator','buyer','quality'}
    if user is None or user.role not in roles:
        raise QuoteError('forbidden','문서 승인 권한이 필요합니다.' if approve else '문서 등록·검수 권한이 필요합니다.',403)


def version(db, version_id, lock=False):
    v = db.scalar(select(DocumentVersion).where(DocumentVersion.id == version_id).with_for_update()) if lock else db.get(DocumentVersion, version_id)
    if v is None:
        raise QuoteError('not_found','자료 버전을 찾을 수 없습니다.',404)
    auth.require_project(db, v.project_id)
    return v


def latest_run(db, v):
    return db.scalar(select(DocumentRun).where(DocumentRun.version_id == v.id).order_by(DocumentRun.id.desc()).limit(1))


def current_ids(versions):
    chosen = {}
    for v in sorted(versions, key=lambda x: x.revision, reverse=True):
        if v.review_status in {'approved','withdrawn'} and (v.effective_on is None or v.effective_on <= operations.today()):
            chosen.setdefault(v.document_id, v)
    # A withdrawal never silently resurrects a superseded revision.
    return {v.id for v in chosen.values() if v.review_status == 'approved'}


def payload(db, v, current=None):
    doc = db.get(ProjectDocument, v.document_id)
    run = latest_run(db, v)
    total, checked = (0,0)
    if run:
        total = db.scalar(select(func.count()).select_from(DocumentElement).where(DocumentElement.run_id == run.id))
        checked = db.scalar(select(func.count()).select_from(DocumentElement).where(DocumentElement.run_id == run.id, DocumentElement.checked))
    return {'id':v.id, 'document_id':doc.id, 'project_id':v.project_id, 'title':doc.title, 'category':doc.category,
            'revision':v.revision, 'filename':v.filename, 'extension':v.extension, 'sha256':v.sha256, 'byte_size':v.byte_size,
            'uploaded_by':v.uploaded_by, 'created_at':v.created_at.isoformat(), 'is_synthetic':v.is_synthetic,
            'review_status':v.review_status, 'effective_on':v.effective_on.isoformat() if v.effective_on else None,
            'is_current':v.id in (current or set()), 'total_elements':total, 'checked_elements':checked,
            'run':None if not run else {'id':run.id,'status':run.status,'parser_version':run.parser_version,'error':run.error,'warnings':run.warnings}}


@router.get('/projects/{project_id}/documents')
def documents(project_id:int, db:Session=DB):
    operations.project(db, project_id)
    rows = list(db.scalars(select(DocumentVersion).where(DocumentVersion.project_id==project_id).order_by(DocumentVersion.id.desc())))
    current = current_ids(rows)
    return {'categories':CATEGORIES, 'max_bytes':MAX_BYTES, 'versions':[payload(db,v,current) for v in rows],
            'summary':{'documents':len({v.document_id for v in rows}),'versions':len(rows),'approved_current':len(current),
                       'pending_review':sum(v.review_status=='draft' for v in rows)}}


@router.post('/projects/{project_id}/documents', status_code=201)
async def upload(project_id:int, request:Request, file:UploadFile=File(...), title:str=Form(...), category:str=Form('기타'),
                 document_id:int|None=Form(None), db:Session=DB):
    writable(db)
    project = operations.project(db, project_id, lock=True)
    title = title.strip()
    if not title or len(title)>200 or category not in CATEGORIES:
        raise ValueError('문서명(1~200자)과 자료 분류를 확인하세요.')
    filename = Path((file.filename or '').replace('\\','/')).name
    if not filename or len(filename)>200 or any(ord(c)<32 for c in filename):
        raise ValueError('파일명을 확인하세요.')
    ext = Path(filename).suffix.lower()
    if ext not in EXTENSIONS:
        raise ValueError('지원 형식: PDF, XLSX/XLS, DOCX, TXT/CSV, PNG/JPG, DWG/DXF/STEP. 실행 파일·매크로 문서는 받지 않습니다.')
    content = await file.read(MAX_BYTES+1)
    if not content or len(content)>MAX_BYTES:
        raise QuoteError('file_size','파일은 0바이트 초과, 20MB 이하로 업로드하세요.',413)
    digest = hashlib.sha256(content).hexdigest()
    duplicate = db.scalar(select(DocumentVersion).where(DocumentVersion.project_id==project_id,DocumentVersion.sha256==digest))
    if duplicate:
        return {'duplicate':True,'version':payload(db,duplicate)}
    if document_id:
        doc = db.get(ProjectDocument, document_id)
        if not doc or doc.project_id != project_id:
            raise QuoteError('not_found','이 프로젝트의 문서가 아닙니다.',404)
        revision = (db.scalar(select(func.max(DocumentVersion.revision)).where(DocumentVersion.document_id==doc.id)) or 0)+1
    else:
        doc = ProjectDocument(project_id=project_id,title=title,category=category,is_synthetic=project.is_synthetic)
        db.add(doc); db.flush(); revision=1
    key = f'{project_id}/{doc.id}/{uuid.uuid4().hex}{ext}'
    v = DocumentVersion(project_id=project_id,document_id=doc.id,revision=revision,filename=filename,extension=ext,
        storage_key=key,sha256=digest,byte_size=len(content),uploaded_by=auth.actor(db,''),is_synthetic=project.is_synthetic)
    db.add(v); db.flush()
    ref = await run_in_threadpool(storage.put, key, content)
    storage.attach(db, v, ref)
    db.add(DocumentRun(project_id=project_id,version_id=v.id,is_synthetic=project.is_synthetic));db.flush()
    operations.audit(db,project_id,auth.actor(db,''),'document.uploaded',v.id,{'document_id':doc.id,'revision':revision,'sha256':digest})
    return {'duplicate':False,'version':payload(db,v)}


def verify_current(db, v):
    latest = db.execute(select(DocumentVersion.id, DocumentVersion.review_status).where(
        DocumentVersion.project_id == v.project_id, DocumentVersion.document_id == v.document_id,
        DocumentVersion.review_status.in_(['approved','withdrawn']),
        (DocumentVersion.effective_on.is_(None) | (DocumentVersion.effective_on <= operations.today())),
    ).order_by(DocumentVersion.revision.desc()).limit(1)).one_or_none()
    if latest != (v.id, 'approved'):
        raise QuoteError('not_current', '현재 승인된 문서 개정이 아닙니다. 다시 검색하세요.',409)


@router.get('/versions/{version_id}')
def detail(version_id:int, offset:int=Query(0,ge=0), limit:int=Query(50,ge=1,le=100), db:Session=DB, approved_only:bool=False):
    v = version(db,version_id);run=latest_run(db,v)
    if approved_only: verify_current(db,v)
    current=current_ids(list(db.scalars(select(DocumentVersion).where(DocumentVersion.project_id==v.project_id))))
    elements = list(db.scalars(select(DocumentElement).where(DocumentElement.run_id==run.id).order_by(DocumentElement.ordinal).offset(offset).limit(limit))) if run else []
    reviews=db.scalars(select(DocumentReview).where(DocumentReview.version_id==v.id).order_by(DocumentReview.id.desc())).all()
    runs=db.scalars(select(DocumentRun).where(DocumentRun.version_id==v.id).order_by(DocumentRun.id.desc())).all()
    return payload(db,v,current)|{'elements':[{'id':e.id,'ordinal':e.ordinal,'kind':e.kind,'location':e.location,'original_text':e.original_text,
        'text':e.reviewed_text if e.reviewed_text is not None else e.original_text,'checked':e.checked,'edit_version':e.edit_version} for e in elements],
        'offset':offset, 'limit':limit,
        'reviews':[{'id':r.id,'actor':r.actor,'action':r.action,'comment':r.comment,'at':r.created_at.isoformat()} for r in reviews],
        'runs':[{'id':r.id,'status':r.status,'error':r.error,'parser_version':r.parser_version,'at':r.created_at.isoformat()} for r in runs]}


@router.get('/versions/{version_id}/original')
def original(version_id:int, db:Session=DB, approved_only:bool=False):
    v=version(db,version_id)
    if approved_only: verify_current(db,v)
    path=storage.materialize(storage.reference(db,v),v.sha256,v.byte_size)
    return FileResponse(path,filename=v.filename,media_type='application/octet-stream',
        background=BackgroundTask(path.unlink,missing_ok=True),
        headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})



class EditIn(BaseModel):
    text:str=Field(max_length=100000)
    checked:bool
    edit_version:int=Field(ge=0)


@router.put('/versions/{version_id}/elements/{element_id}')
def edit_element(version_id:int, element_id:int, data:EditIn, db:Session=DB):
    writable(db);v=version(db,version_id,True);run=latest_run(db,v)
    if v.review_status not in {'draft','rejected'} or not run or run.status!='ready':
        raise QuoteError('locked','추출 완료된 미승인 자료만 검수할 수 있습니다. 승인 자료는 새 개정을 올리세요.',409)
    e=db.get(DocumentElement,element_id)
    if not e or e.run_id!=run.id:
        raise QuoteError('not_found','현재 처리 결과의 항목이 아닙니다.',404)
    if e.edit_version!=data.edit_version:
        raise QuoteError('stale_edit','다른 사용자가 수정했습니다. 새로고침 후 다시 검수하세요.',409)
    if data.checked and not data.text.strip():
        raise ValueError('빈 내용을 검수 완료로 표시할 수 없습니다.')
    operations.audit(db,v.project_id,auth.actor(db,''),'document.element_reviewed',v.id,{'element_id':e.id,'before':e.reviewed_text,'after':data.text,'checked':data.checked})
    e.reviewed_text=data.text;e.checked=data.checked;e.edit_version+=1;v.review_status='draft'
    return {'saved':True,'edit_version':e.edit_version}


class ReviewIn(BaseModel):
    action:Literal['approve','reject','withdraw']
    run_id:int
    comment:str=Field(min_length=1,max_length=2000)
    effective_on:date|None=None


@router.post('/versions/{version_id}/review')
def review(version_id:int,data:ReviewIn,db:Session=DB):
    writable(db,True);v=version(db,version_id,True)
    doc=db.get(ProjectDocument,v.document_id,with_for_update=True)
    run=latest_run(db,v)
    if not data.comment.strip():raise ValueError('검수 의견을 입력하세요.')
    if not run or run.id!=data.run_id:
        raise QuoteError('stale_run','처리 결과가 변경됐습니다. 다시 확인하세요.',409)
    if data.action=='withdraw':
        if v.review_status!='approved':raise QuoteError('locked','승인 자료만 철회할 수 있습니다.',409)
        v.review_status='withdrawn'
    else:
        if v.review_status not in {'draft','rejected'}:
            raise QuoteError('locked','이미 승인·철회된 버전입니다. 새 개정으로 변경하세요.',409)
        if data.action=='approve':
            if run.status!='ready':raise QuoteError('not_ready','추출 완료 후 승인할 수 있습니다.',409)
            total=db.scalar(select(func.count()).select_from(DocumentElement).where(DocumentElement.run_id==run.id))
            unchecked=db.scalar(select(func.count()).select_from(DocumentElement).where(DocumentElement.run_id==run.id,~DocumentElement.checked))
            if not total or unchecked:raise QuoteError('review_incomplete','모든 추출 항목을 원본과 대조하고 검수 완료로 표시하세요.',409)
            newer=db.scalar(select(DocumentVersion.id).where(DocumentVersion.document_id==doc.id,DocumentVersion.revision>v.revision,DocumentVersion.review_status.in_(['approved','withdrawn'])))
            if newer:raise QuoteError('old_revision','이미 승인된 이후 개정이 있습니다. 새 개정으로 등록하세요.',409)
            v.review_status='approved';v.effective_on=data.effective_on or operations.today()
        else:v.review_status='rejected'
    db.add(DocumentReview(project_id=v.project_id,version_id=v.id,run_id=run.id,actor=auth.actor(db,''),action=data.action,comment=data.comment.strip(),is_synthetic=v.is_synthetic))
    operations.audit(db,v.project_id,auth.actor(db,''),'document.'+data.action,v.id,{'run_id':run.id,'comment':data.comment.strip()})
    db.flush();return payload(db,v)


@router.post('/versions/{version_id}/retry')
def retry(version_id:int,db:Session=DB):
    writable(db);v=version(db,version_id,True);previous=latest_run(db,v)
    if v.review_status in {'approved','withdrawn'} or (previous and previous.status in {'queued','running'}):
        raise QuoteError('locked','승인·철회·처리 중인 자료는 재처리할 수 없습니다.',409)
    if previous and previous.status=='ready':
        raise QuoteError('locked','완료된 추출 결과는 검수하거나 새 문서 개정으로 변경하세요.',409)
    db.add(DocumentRun(project_id=v.project_id,version_id=v.id,is_synthetic=v.is_synthetic));v.review_status='draft'
    operations.audit(db,v.project_id,auth.actor(db,''),'document.retry',v.id,{})
    db.flush();return payload(db,v)


@router.get('/projects/{project_id}/search')
def search(project_id:int,q:str=Query(min_length=2,max_length=100),db:Session=DB,mode:Literal["keyword","semantic"]="keyword"):
    operations.project(db,project_id)
    versions=list(db.scalars(select(DocumentVersion).where(DocumentVersion.project_id==project_id)))
    current=current_ids(versions);hits=[]
    if mode == 'semantic':
        from app.documents.intelligence import rank
        records = []
        for v in versions:
            if v.id not in current: continue
            run = latest_run(db,v)
            if not run or run.status != 'ready': continue
            for e in db.scalars(select(DocumentElement).where(DocumentElement.run_id == run.id, DocumentElement.project_id == project_id, DocumentElement.checked).order_by(DocumentElement.ordinal)):
                records.append({'version_id':v.id,'document_id':v.document_id,'title':db.get(ProjectDocument,v.document_id).title,'revision':v.revision,
                    'element_id':e.id,'ordinal':e.ordinal,'location':e.location,'content':e.reviewed_text if e.reviewed_text is not None else e.original_text, 'search_context':db.get(ProjectDocument,v.document_id).title})
        return {'mode':'approved_semantic','notice':'현행 승인 자료의 검색 적합도 순입니다. 의미·키워드·중량 조건을 함께 반영합니다. 점수는 정확도 확률이 아니며 원문을 확인하세요.','hits':rank(q,records)}
    for v in versions:
        if v.id not in current:continue
        run=latest_run(db,v)
        if not run or run.status!='ready':continue
        text=func.coalesce(DocumentElement.reviewed_text,DocumentElement.original_text)
        for e in db.scalars(select(DocumentElement).where(DocumentElement.run_id==run.id,DocumentElement.checked,text.icontains(q,autoescape=True)).order_by(DocumentElement.ordinal).limit(30-len(hits))):
            content=e.reviewed_text if e.reviewed_text is not None else e.original_text
            pos=content.casefold().find(q.casefold());start=max(0,pos-100)
            hits.append({'version_id':v.id,'document_id':v.document_id,'title':db.get(ProjectDocument,v.document_id).title,'revision':v.revision,
                'element_id':e.id,'ordinal':e.ordinal,'location':e.location,'text':content[start:start+600]})
        if len(hits)>=30:break
    return {'mode':'approved_keyword','notice':'승인·적용된 현행 문서의 키워드 검색입니다. 의미 검색은 검색 방식에서 선택하세요. 생성 답변은 제공하지 않습니다.','hits':hits}


@router.get('/versions/{version_id}/package')
def export_package(version_id:int,db:Session=DB,approved_only:bool=False):
    from fastapi.responses import JSONResponse
    v=version(db,version_id);run=latest_run(db,v)
    if approved_only: verify_current(db,v)
    if v.review_status!='approved' or not run or run.status!='ready':
        raise QuoteError('not_approved','승인된 추출 결과만 AI Ready JSON으로 내보낼 수 있습니다.',409)
    doc=db.get(ProjectDocument,v.document_id)
    project=operations.project(db,v.project_id)
    with storage.verified(db,v):
        pass
    approvals=db.scalars(select(DocumentReview).where(DocumentReview.version_id==v.id,DocumentReview.action=='approve').order_by(DocumentReview.id.desc())).all()
    elements=list(db.scalars(select(DocumentElement).where(DocumentElement.run_id==run.id).order_by(DocumentElement.ordinal)))
    package={'schema':'acos.ai-ready.v1','project':{'id':project.id,'code':project.project_code,'is_synthetic':project.is_synthetic},
        'document':{'id':doc.id,'title':doc.title,'category':doc.category,'version_id':v.id,'revision':v.revision,'review_status':v.review_status,
                    'effective_on':v.effective_on.isoformat() if v.effective_on else None,'original_filename':v.filename,'original_sha256':v.sha256},
        'approval':[{'actor':a.actor,'comment':a.comment,'at':a.created_at.isoformat()} for a in approvals],
        'extraction':{'run_id':run.id,'parser_version':run.parser_version,'warnings':run.warnings},
        'elements':[{'id':e.id,'kind':e.kind,'location':e.location,'original_text':e.original_text,'reviewed_text':e.reviewed_text,
                     'text':e.reviewed_text if e.reviewed_text is not None else e.original_text,'checked':e.checked,'edit_version':e.edit_version} for e in elements]}
    return JSONResponse(package,headers={'Content-Disposition':f'attachment; filename="acos-document-{v.id}.json"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})


@router.post('/versions/{version_id}/classify')
def classify_document(version_id:int,db:Session=DB):
    writable(db)
    v=version(db,version_id);run=latest_run(db,v)
    if not run or run.status != 'ready':
        raise QuoteError('not_ready','본문 추출이 완료된 뒤 AI 분류를 실행하세요.',409)
    from app.documents.intelligence import classify
    elements=db.scalars(select(DocumentElement).where(DocumentElement.run_id==run.id,DocumentElement.project_id==v.project_id).order_by(DocumentElement.ordinal)).all()
    text='\n'.join(e.reviewed_text if e.reviewed_text is not None else e.original_text for e in elements)
    result=classify(text)
    import hashlib
    result.update(run_id=run.id,content_hash=hashlib.sha256(text.encode()).hexdigest(),category=db.get(ProjectDocument,v.document_id).category)
    return result

class CategoryChange(BaseModel):
    category: Literal['고객 요구사항','견적·계약','설계·BOM','구매·조달','제작·조립','FAT·품질','설치·인수','정산·회고','기타']
    previous_category: str
    run_id: int
    content_hash: str

@router.put('/versions/{version_id}/category')
def apply_category(version_id:int,body:CategoryChange,db:Session=DB):
    writable(db)
    v=version(db,version_id,True)
    doc=db.scalar(select(ProjectDocument).where(ProjectDocument.id==v.document_id).with_for_update())
    run=latest_run(db,v)
    count=db.scalar(select(func.count()).select_from(DocumentVersion).where(DocumentVersion.document_id==v.document_id))
    if count != 1 or v.review_status not in {'draft','rejected'}:
        raise QuoteError('locked','분류 변경은 승인 이력이 없는 신규 문서에서만 가능합니다.',409)
    if not run or run.id!=body.run_id or run.status!='ready' or doc.category!=body.previous_category:
        raise QuoteError('stale_edit','자료 상태가 변경되었습니다. AI 분류를 다시 실행하세요.',409)
    elements=db.scalars(select(DocumentElement).where(DocumentElement.run_id==run.id).order_by(DocumentElement.ordinal)).all()
    import hashlib
    text='\n'.join(e.reviewed_text if e.reviewed_text is not None else e.original_text for e in elements)
    if hashlib.sha256(text.encode()).hexdigest()!=body.content_hash:
        raise QuoteError('stale_edit','본문이 변경되었습니다. AI 분류를 다시 실행하세요.',409)
    # Rejected/withdrawn formerly approved documents must preserve their historical classification.
    approved=db.scalar(select(DocumentReview.id).where(DocumentReview.version_id==v.id,DocumentReview.action=='approve').limit(1))
    if approved: raise QuoteError('locked','승인 이력이 있는 문서의 분류는 변경할 수 없습니다.',409)
    previous=doc.category;doc.category=body.category
    operations.audit(db,v.project_id,auth.actor(db,''),'document.category_changed',v.id,{'previous':previous,'category':body.category,'run_id':run.id})
    db.flush()
    return {'category':doc.category}
