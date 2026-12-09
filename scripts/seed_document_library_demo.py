"""Idempotent, local-only sample library. Real upload/extract/review pipeline; no real documents overwritten."""
import asyncio
import io
import json
from datetime import date, datetime, timezone
from pathlib import Path
from sqlalchemy import select, text, func
from sqlalchemy.orm import Session
from starlette.datastructures import UploadFile
from app.api import documents as api
from app.db.models import Project, User, DocumentVersion, DocumentRun, DocumentElement, OperationAudit
from app.db.session import make_engine
from app.documents.extract import extract
from app.documents import storage

BATCH='SAMPLE-LIBRARY-V1'
SCENARIOS=[
    dict(code='SAMPLE-LIBRARY-CONVEYOR',name='[샘플] 500kg 자동차부품 컨베이어',customer='가상 자동차부품사',industry='자동차',equipment='컨베이어',load='500kg',old='450kg',days=45,price='85,000,000',cost='71,000,000',actual=48,
         spec='최대 운반 하중 500kg. 컨베이어 속도 분당 10m. 길이 12m. 실내 설치. 전장 제어 포함.',bom='기어드 모터 2대, 인버터 2대, 구동 체인 24m, 안전센서 4개',risk='설치 현장 바닥 보강으로 추가 비용 3,000,000원 발생. 현장 조사 항목을 견적에 포함할 것.'),
    dict(code='SAMPLE-LIBRARY-LIFTER',name='[샘플] 2톤 금형 리프터',customer='가상 금형제조사',industry='자동차',equipment='리프터',load='2000kg',old='1800kg',days=60,price='125,000,000',cost='110,000,000',actual=67,
         spec='최대 인양 하중 2톤(2000kg). 상승 높이 3m. 낙하 방지 장치와 이중 안전센서 적용. 유압 구동.',bom='유압 실린더 2대, 유압 파워팩 1대, 위치센서 6개, 안전 브레이크 2대',risk='유압 실린더 납품이 7일 늦어져 납기 지연. 공급사 재고와 대체 규격을 발주 전에 확인할 것.'),
    dict(code='SAMPLE-LIBRARY-BATTERY',name='[샘플] 배터리 모듈 조립라인',customer='가상 배터리제조사',industry='2차전지',equipment='조립라인',load='80kg',old='60kg',days=90,price='320,000,000',cost='279,000,000',actual=92,
         spec='배터리 모듈 최대 중량 80kg. 사이클 타임 40초. 자동 체결, 토크 검사, 바코드 추적. 정전기 방지 작업대 적용.',bom='서보 모터 8대, 토크 드라이버 4대, 바코드 리더 2대, PLC 1대',risk='토크 검사 조건 변경으로 재검증 비용 8,000,000원 발생. 검사 범위와 변경 비용을 견적 조건에 명시할 것.'),
]


def seed(db):
    db.execute(text('select pg_advisory_xact_lock(hashtextextended(:batch,0))'),{'batch':BATCH})
    user=db.scalar(select(User).where(User.username=='sample-library-author'))
    if user is None:
        user=User(username='sample-library-author',display_name='샘플 자료 생성',role='viewer',active=False,password_hash='!disabled-sample-account')
        db.add(user);db.flush()
    if user.active or user.role!='viewer': raise RuntimeError('Sample attribution account must stay disabled.')
    db.info['principal']=User(id=user.id,username=user.username,display_name=user.display_name,role='admin')
    db.info['allowed_projects']=None
    reports=[]
    for item in SCENARIOS:
        p=db.scalar(select(Project).where(Project.project_code==item['code']))
        if p:
            if not p.is_synthetic: raise RuntimeError('Existing non-synthetic project; abort.')
            marker=db.scalar(select(OperationAudit.id).where(OperationAudit.project_id==p.id,OperationAudit.action=='sample.library.created'))
            if not marker: raise RuntimeError('Partial batch detected. Preserve and inspect before retry.')
            reports.append({'id':p.id,'project_code':p.project_code,'created':False});continue
        p=Project(project_code=item['code'],name=item['name'],customer=item['customer'],industry=item['industry'],status='done',is_synthetic=True,order_date=date(2023,6,1))
        db.add(p);db.flush()
        def register(title,category,body,filename,doc=None,approve=True):
            raw=body.encode('utf-8') if isinstance(body,str) else body
            result=asyncio.run(api.upload(p.id,None,UploadFile(filename=filename,file=io.BytesIO(raw)),title,category,doc,db))
            v=db.get(DocumentVersion,result['version']['id'])
            run=api.latest_run(db,v)
            path=storage.materialize(storage.reference(db,v),v.sha256,v.byte_size)
            try: output=extract(path,v.extension)
            finally: path.unlink(missing_ok=True)
            run.status='ready';run.warnings=output['warnings'];run.parser_version=output['parser_version'];run.started_at=run.completed_at=datetime.now(timezone.utc)
            for ordinal,element in enumerate(output['elements'],1):
                db.add(DocumentElement(project_id=p.id,run_id=run.id,ordinal=ordinal,kind=element['kind'],location=element['location'],original_text=element['text'],is_synthetic=True))
            db.flush()
            if approve:
                for e in db.scalars(select(DocumentElement).where(DocumentElement.run_id==run.id)):
                    api.edit_element(v.id,e.id,api.EditIn(text=e.original_text,checked=True,edit_version=e.edit_version),db)
                api.review(v.id,api.ReviewIn(action='approve',run_id=run.id,comment='자동 생성한 가상 샘플의 텍스트를 대조한 데모 승인입니다. 실무 자료가 아닙니다.',effective_on=date(2023,6,1)),db)
            return v
        prefix=f'[가상 샘플 · 실무 사용 금지] {item["code"]}\n자료 작성 기준: 2023년 6월. 금액은 부가세 별도 원화.\n\n'
        old=register('[샘플] 요구사양서','고객 요구사항',prefix+f'구 개정: {item["equipment"]} 운반 하중 {item["old"]}. 이후 개정에서 변경됨.','요구사양서_Rev1.txt')
        register('[샘플] 요구사양서','고객 요구사항',prefix+item['spec']+f'\n\n목표 제작 납기 {item["days"]}일. 최신 요구조건은 이 개정을 적용한다.','요구사양서_Rev2.txt',doc=old.document_id)
        register('[샘플] 최종견적서','견적·계약',prefix+f'{item["equipment"]} 공급 견적 금액 {item["price"]}원. 제작 납기 {item["days"]}일.\n\n지급 조건: 계약금 30%, 중도금 40%, 인수 후 잔금 30%. 국내 설치 포함. 운반 하중 {item["load"]}.\n\n과거 가격이므로 현재 견적 작성 시 자재 단가와 공급 범위를 다시 검토한다.','최종견적서.txt')
        register('[샘플] 설계 BOM','설계·BOM',prefix+f'{item["equipment"]} 주요 부품 구성\n\n'+item['bom']+'\n\n부품 수량은 샘플 설계 기준이며 발주용으로 사용할 수 없다.','설계_BOM.txt')
        register('[샘플] 정산 및 회고','정산·회고',prefix+f'최종 실제 원가 {item["cost"]}원. 실제 소요일 {item["actual"]}일. 최초 목표 {item["days"]}일.\n\n'+item['risk'],'정산회고.txt')
        from PIL import Image,ImageDraw,ImageFont
        image=Image.new('RGB',(1600,500),'white')
        fontpath=Path('/System/Library/Fonts/Supplemental/Arial.ttf')
        font=ImageFont.truetype(str(fontpath),42) if fontpath.exists() else ImageFont.load_default(size=40)
        ImageDraw.Draw(image).multiline_text((40,40),f'SAMPLE ONLY - NOT FOR PRODUCTION\n{item["code"]}\nLOAD: {item["load"]}\nTARGET LEAD TIME: {item["days"]} DAYS',font=font,fill='black',spacing=20)
        out=io.BytesIO();image.save(out,format='PNG')
        register('[샘플] 스캔 메모 · 검수 체험','고객 요구사항',out.getvalue(),'스캔메모.png',approve=False)
        db.add(OperationAudit(project_id=p.id,actor='샘플 자료 생성',action='sample.library.created',entity_id=p.id,details={'batch':BATCH,'synthetic':True,'documents':5,'versions':6}))
        db.flush();reports.append({'id':p.id,'project_code':p.project_code,'created':True})
    return reports


def main():
    engine=make_engine()
    if engine.url.host not in ('localhost','127.0.0.1',None): raise RuntimeError('Local development DB only.')
    with Session(engine) as db,db.begin(): result=seed(db)
    print(json.dumps(result,ensure_ascii=False,indent=2))

if __name__=='__main__':main()
