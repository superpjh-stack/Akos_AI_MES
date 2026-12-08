"""Durable upload manifests. Each item commits separately and can resume by hash."""
import hashlib
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, File, Query, Request, UploadFile
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select, func
from sqlalchemy.orm import Session

from app import config
from app.api.dependencies import get_db
from app.api import documents as library
from app.db.models import IngestionBatch, IngestionItem, DocumentVersion, DocumentRun, DocumentWorker
from app.services import auth, operations
from app.services.quotes import QuoteError

router = APIRouter(prefix='/api/library', tags=['자료 수집 작업'])
DB = Depends(get_db, scope='function')


class ManifestFile(BaseModel):
    filename: str = Field(min_length=1,max_length=200)
    byte_size: int = Field(gt=0,le=library.MAX_BYTES)
    sha256: str = Field(pattern=r'^[0-9a-f]{64}$')

    @field_validator('filename')
    @classmethod
    def valid_filename(cls, v):
        if '/' in v or '\\' in v or any(ord(c)<32 for c in v) or Path(v).suffix.lower() not in library.EXTENSIONS:
            raise ValueError('지원 형식의 파일명만 사용할 수 있습니다.')
        return v


class BatchIn(BaseModel):
    name: str = Field(min_length=1,max_length=200)
    category: str = '기타'
    request_key: str = Field(min_length=16,max_length=64,pattern=r'^[a-zA-Z0-9-]+$')
    files: list[ManifestFile] = Field(min_length=1,max_length=1000)


def batch(db, batch_id):
    row=db.get(IngestionBatch,batch_id)
    if row is None:raise QuoteError('not_found','수집 작업을 찾을 수 없습니다.',404)
    auth.require_project(db,row.project_id)
    return row


def summary(db, b):
    # Bounded to 1,000 manifest items, joined latest runs; no per-file query loop.
    latest=select(DocumentRun.version_id,func.max(DocumentRun.id).label('run_id')).group_by(DocumentRun.version_id).subquery()
    rows=db.execute(select(IngestionItem,DocumentVersion,DocumentRun)
        .outerjoin(DocumentVersion,IngestionItem.version_id==DocumentVersion.id)
        .outerjoin(latest,latest.c.version_id==DocumentVersion.id)
        .outerjoin(DocumentRun,DocumentRun.id==latest.c.run_id)
        .where(IngestionItem.batch_id==b.id).order_by(IngestionItem.ordinal)).all()
    current=library.current_ids(list(db.scalars(select(DocumentVersion).where(DocumentVersion.project_id==b.project_id))))
    counts={'total':len(rows),'received':0,'duplicates':0,'queued':0,'running':0,'ready':0,'failed':0,'approved':0,'searchable':0,'bytes':0}
    items=[]
    for item,v,run in rows:
        counts['bytes']+=item.byte_size
        if v:
            counts['received']+=1;counts['duplicates']+=int(item.duplicate)
            if run:counts[run.status]+=1
            counts['approved']+=int(v.review_status=='approved')
            counts['searchable']+=int(v.id in current)
        items.append({'id':item.id,'ordinal':item.ordinal,'filename':item.filename,'byte_size':item.byte_size,'sha256':item.sha256,
            'version_id':item.version_id,'duplicate':item.duplicate,'status':run.status if run else 'pending',
            'review_status':v.review_status if v else None,'error':run.error if run else None})
    return {'id':b.id,'name':b.name,'project_id':b.project_id,'category':b.category,'created_by':b.created_by,
        'created_at':b.created_at.isoformat(),'summary':counts,'items':items}


@router.post('/projects/{project_id}/batches',status_code=201)
def create_batch(project_id:int,data:BatchIn,db:Session=DB):
    library.writable(db);project=operations.project(db,project_id,lock=True)
    if not data.name.strip() or data.category not in library.CATEGORIES:raise ValueError('작업명과 자료 분류를 확인하세요.')
    manifest=hashlib.sha256(json.dumps(data.model_dump(exclude={'request_key'}),sort_keys=True,ensure_ascii=False).encode()).hexdigest()
    existing=db.scalar(select(IngestionBatch).where(IngestionBatch.project_id==project_id,IngestionBatch.request_key==data.request_key))
    if existing:
        if existing.manifest_hash!=manifest:raise QuoteError('manifest_conflict','동일 요청 키에 다른 목록이 있습니다.',409)
        return summary(db,existing)
    b=IngestionBatch(project_id=project_id,name=data.name.strip(),category=data.category,created_by=auth.actor(db,''),
        request_key=data.request_key,manifest_hash=manifest,is_synthetic=project.is_synthetic)
    db.add(b);db.flush()
    for i,f in enumerate(data.files,1):
        db.add(IngestionItem(project_id=project_id,batch_id=b.id,ordinal=i,filename=f.filename,byte_size=f.byte_size,
            sha256=f.sha256,is_synthetic=project.is_synthetic))
    operations.audit(db,project_id,auth.actor(db,''),'document.batch_created',b.id,{'files':len(data.files)})
    db.flush();return summary(db,b)


@router.get('/projects/{project_id}/batches')
def list_batches(project_id:int,offset:int=Query(0,ge=0),limit:int=Query(10,ge=1,le=30),db:Session=DB):
    operations.project(db,project_id)
    total=db.scalar(select(func.count()).select_from(IngestionBatch).where(IngestionBatch.project_id==project_id))
    rows=db.scalars(select(IngestionBatch).where(IngestionBatch.project_id==project_id).order_by(IngestionBatch.id.desc()).offset(offset).limit(limit)).all()
    workers=db.scalar(select(func.count()).select_from(DocumentWorker).where(DocumentWorker.heartbeat_at>datetime.now(timezone.utc)-timedelta(minutes=3)))
    return {'total':total,'offset':offset,'limit':limit,'batches':[{k:v for k,v in summary(db,b).items() if k!='items'} for b in rows],
        'runtime':{'storage':config.DOCUMENT_STORAGE,'worker_mode':'embedded' if config.EMBEDDED_WORKER else 'independent','active_workers':workers}}


@router.get('/batches/{batch_id}')
def get_batch(batch_id:int,db:Session=DB):
    return summary(db,batch(db,batch_id))


@router.post('/batches/{batch_id}/items/{item_id}/file')
async def upload_item(batch_id:int,item_id:int,request:Request,file:UploadFile=File(...),db:Session=DB):
    library.writable(db);b=batch(db,batch_id)
    # Same lock order as normal uploads prevents batch/direct upload deadlocks.
    operations.project(db,b.project_id,lock=True)
    item=db.scalar(select(IngestionItem).where(IngestionItem.id==item_id,IngestionItem.batch_id==b.id).with_for_update())
    if not item:raise QuoteError('not_found','수집 항목을 찾을 수 없습니다.',404)
    if item.version_id:
        return {'received':True,'duplicate':item.duplicate,'version_id':item.version_id}
    content=await file.read(library.MAX_BYTES+1)
    if file.filename!=item.filename or len(content)!=item.byte_size or hashlib.sha256(content).hexdigest()!=item.sha256:
        raise QuoteError('manifest_mismatch','선택한 파일이 등록된 목록의 파일명·크기·해시와 다릅니다.',409)
    await file.seek(0)
    result=await library.upload(b.project_id,request,file,item.filename,b.category,None,db)
    item.version_id=result['version']['id'];item.duplicate=result['duplicate']
    db.flush()
    return {'received':True,'duplicate':item.duplicate,'version_id':item.version_id}
