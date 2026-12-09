"""Local, additive 10-project business-flow demo. Re-runs preserve user edits."""
import asyncio
import io
import json
from datetime import datetime, time, timedelta, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo
from sqlalchemy import select, text, func
from sqlalchemy.orm import Session
from starlette.datastructures import UploadFile
from app.db.models import (Project, User, Quote, Budget, BomLine, Settlement, PurchaseOrder,
    GoodsReceipt, FatResult, OperationAudit, ProjectDocument, DocumentVersion, DocumentElement)
from app.db.workspace_models import ProcessResult, MaterialUsage
from app.db.session import make_engine
from app.services import quotes, operations
from app.api import documents as documents_api
from app.documents.extract import extract
from app.documents import storage
from app.api.workspace.procurement_contracts import ProcurementFilters, MaterialHistoryFilters
from app.services.workspace.procurement_queries import order_rows, material_history

BATCH='SAMPLE-FLOW-V1'
ACTOR='연계 샘플 생성'
SCENARIOS=[
 ('자동차부품 컨베이어','컨베이어','자동차','정상 진행'),
 ('금형 리프터','리프터','자동차','납기 초과'),
 ('배터리 모듈 조립라인','조립라인','2차전지','부분 입고'),
 ('물류 자동 분류기','분류기','물류','입고 대기'),
 ('반도체 이송장치','이송장치','반도체','납기 미확인'),
 ('식품 포장라인','포장기','식품','지연 예상'),
 ('로봇 용접셀','용접셀','자동차','FAT 재검사'),
 ('팔레트 적재장치','적재기','물류','정상 완료'),
 ('전장 검사장치','검사기','전자','지연 완료'),
 ('정밀 조립설비','조립기','정밀기계','원가 초과 완료'),
]
MATERIALS=[('구동 모터',2,2400000),('제어반 PLC',1,3800000),('안전 센서',8,180000),('기계 프레임',1,6500000),('구동 유닛',2,1600000)]


def register_document(db,p,title,category,body):
    raw=f'[가상 테스트 샘플 · 실무 사용 금지]\n프로젝트: {p.project_code} / {p.name}\n\n{body}'.encode()
    result=asyncio.run(documents_api.upload(p.id,None,UploadFile(filename=title+'.txt',file=io.BytesIO(raw)),title,category,None,db))
    v=db.get(DocumentVersion,result['version']['id']); run=documents_api.latest_run(db,v)
    path=storage.materialize(storage.reference(db,v),v.sha256,v.byte_size)
    try: output=extract(path,v.extension)
    finally: path.unlink(missing_ok=True)
    run.status='ready';run.warnings=output['warnings'];run.parser_version=output['parser_version']
    run.started_at=run.completed_at=datetime.now(timezone.utc)
    for n,e in enumerate(output['elements'],1):
        db.add(DocumentElement(project_id=p.id,run_id=run.id,ordinal=n,kind=e['kind'],location=e['location'],original_text=e['text'],is_synthetic=True))
    db.flush()
    for e in db.scalars(select(DocumentElement).where(DocumentElement.run_id==run.id)):
        documents_api.edit_element(v.id,e.id,documents_api.EditIn(text=e.original_text,checked=True,edit_version=e.edit_version),db)
    documents_api.review(v.id,documents_api.ReviewIn(action='approve',run_id=run.id,comment='생성된 가상 텍스트와 대조한 테스트 승인'),db)


def seed(db):
    db.execute(text('select pg_advisory_xact_lock(hashtextextended(:batch,0))'),{'batch':BATCH})
    user=db.scalar(select(User).where(User.username=='sample-flow-author'))
    if not user:
        user=User(username='sample-flow-author',display_name=ACTOR,role='viewer',active=False,password_hash='!disabled-sample-account')
        db.add(user);db.flush()
    if user.active or user.role!='viewer': raise RuntimeError('Sample account must remain disabled.')
    db.info['principal']=User(id=user.id,username=user.username,display_name=ACTOR,role='admin')
    db.info['allowed_projects']=None
    today=operations.today();reports=[]
    for index,(name,equipment,industry,scenario) in enumerate(SCENARIOS,1):
        code=f'SAMPLE-FLOW-{index:02}'
        p=db.scalar(select(Project).where(Project.project_code==code))
        if p:
            marker=db.scalar(select(OperationAudit.id).where(OperationAudit.project_id==p.id,OperationAudit.action=='sample.flow.created'))
            if not p.is_synthetic or not marker: raise RuntimeError('Existing unrelated or partial project: '+code)
            reports.append({'id':p.id,'code':code,'created':False});continue
        done=index>=8
        order_date=today-timedelta(days=80 if done else 24)
        p=Project(project_code=code,name=f'[연계샘플 {index:02}] {name} · {scenario}',customer=f'가상 고객사 {index:02}',industry=industry,
                  status='done' if done else 'active',order_date=order_date,requested_days=60,is_synthetic=True)
        db.add(p);db.flush()
        materials=[(n,q,price+index*10000) for n,q,price in MATERIALS]
        lines=[dict(category='material',name=n,quantity=q,unit_price=price,unit='EA',spec=f'{equipment} 전용') for n,q,price in materials]
        lines += [dict(category='labor',name='설계·조립 작업',quantity=30+index,unit_price=350000,unit='MD'),dict(category='transport',name='현장 설치 운송',quantity=1,unit_price=2000000,unit='식')]
        quote=quotes.create_quote(db,{'project_id':p.id,'quote_no':f'{code}-Q01','quote_date':order_date-timedelta(days=5),'delivery_days':60,
          'remarks':f'가상 테스트 자료 / {scenario}', 'items':[dict(name=name,equipment_type=equipment,quantity=1,width_mm=1500,length_mm=6000,payload_ton=.5+index*.1,lines=lines)]})
        quote.started_at=datetime.combine(quote.quote_date,time(9),ZoneInfo('Asia/Seoul'))
        item=p.items[0]
        material_total=sum(q*price for _,q,price in materials);labor_total=(30+index)*350000
        cost=material_total+labor_total+2000000
        db.add(Budget(project_id=p.id,contract_amount=quote.total_amount,material_total=material_total,labor_total=labor_total,expense_total=2000000,
                      design_cost=0,direct_cost_total=cost,indirect_cost=0,admin_cost=0,total_cost=cost,is_synthetic=True))
        for j,(name_m,qty,price) in enumerate(materials,1):
            supplier=f'가상 공급사 {j:02}'
            db.add(BomLine(project_id=p.id,item_id=item.id,line_no=str(j),name=name_m,spec=f'{equipment} 전용',quantity=qty,total_quantity=qty,
                           unit='EA',unit_price=price,amount=qty*price,vendor=supplier,lead_time_days=14,is_synthetic=True))
        db.flush();quotes.confirm(db,quote.id,ACTOR)
        quote.confirmed_at=datetime.combine(order_date-timedelta(days=1),time(14),ZoneInfo('Asia/Seoul'))
        po_text=[]
        for j,(name_m,qty,price) in enumerate(materials,1):
            needed=order_date+timedelta(days=25) if done else today+timedelta(days=-4 if index==2 else 7)
            promised=None if index==5 else needed+timedelta(days=5 if index in (6,9) else 0)
            po=PurchaseOrder(project_id=p.id,reference=f'{code}-PO{j:02}',material=name_m,supplier=f'가상 공급사 {j:02}',quantity=qty,unit='EA',
                             ordered_on=order_date+timedelta(days=2),needed_on=needed,promised_on=promised,recorded_by=ACTOR,is_synthetic=True)
            db.add(po);db.flush()
            received_qty=Decimal(qty) if done or index in (1,7) else Decimal(qty)/2
            if index==4 or (index in (2,5,6) and j>2): received_qty=Decimal(0)
            po_text.append(f'{po.reference}: {name_m} / {qty} EA / 단가 {price:,}원 / {po.supplier} / 필요일 {needed} / 약속일 {promised or "미확인"} / 입고 {received_qty} EA')
            if not received_qty: continue
            received_on=(needed+timedelta(days=5 if index==9 else -2)) if done else today-timedelta(days=5)
            receipt=GoodsReceipt(purchase_id=po.id,reference=f'{code}-GR{j:02}',supplier=po.supplier,quantity=received_qty,received_on=received_on,
                                 lot=f'{code}-LOT{j:02}',recorded_by=ACTOR,is_synthetic=True)
            db.add(receipt);db.flush()
            started=datetime.combine(received_on+timedelta(days=1),time(9),ZoneInfo('Asia/Seoul'))
            result=ProcessResult(project_id=p.id,process_code='전장' if j in (2,3) else '조립',operator=f'가상 작업자 {j}',equipment_code=f'FLOW-EQ-{index:02}',part_code=f'FLOW-PART-{j:02}',
                quantity=1,unit='EA',hours=4,started_at=started,ended_at=started+timedelta(hours=4),lot=f'{code}-OUT{j:02}',recorded_by=ACTOR,is_synthetic=True)
            db.add(result);db.flush()
            db.add(MaterialUsage(project_id=p.id,receipt_id=receipt.id,result_id=result.id,quantity=received_qty if done else received_qty/2,unit='EA',recorded_by=ACTOR,is_synthetic=True))
        if done or index==7:
            first=FatResult(project_id=p.id,item_code='안전 인터록',product_code=code,standard='비상 정지 후 재가동 차단',tested_on=today-timedelta(days=4 if not done else 20),
                            result='FAIL' if index==7 else 'PASS',issue='센서 간헐 신호' if index==7 else '',action='배선 보강 및 재검사' if index==7 else '',recorded_by=ACTOR,is_synthetic=True)
            db.add(first);db.flush()
            if index==7: db.add(FatResult(project_id=p.id,item_code=first.item_code,product_code=code,standard=first.standard,tested_on=today-timedelta(days=2),result='PASS',previous_id=first.id,action='배선 보강 후 정상',recorded_by=ACTOR,is_synthetic=True))
        actual=None
        if done:
            actual=cost if index==8 else cost+3000000 if index==9 else quote.total_amount+2000000
            actual_days=65 if index==9 else 60
            db.add(Settlement(project_id=p.id,material_cost=material_total,labor_cost=labor_total,expense_cost=actual-material_total-labor_total,design_cost=0,
                              actual_cost=actual,actual_days=actual_days,delivered_date=order_date+timedelta(days=actual_days),is_synthetic=True))
        register_document(db,p,'수주 확인 및 요구사양','견적·계약',f'수주번호 {code}-SO01\n수주일 {order_date}\n고객 {p.customer}\n설비 {name}\n계약금액 {quote.total_amount:,}원 (VAT 별도)\n납기 60일\n계약금 30%, 중도금 40%, 잔금 30%\n시나리오 {scenario}\n운반 하중 {item.payload_ton}톤, 폭 1500mm, 길이 6000mm')
        register_document(db,p,'확정 견적 및 BOM','설계·BOM',f'견적번호 {quote.quote_no}\n견적일 {quote.quote_date}\n확정 금액 {quote.total_amount:,}원\n예산 원가 {cost:,}원\n'+ '\n'.join(f'{n}: {q} EA × {price:,}원 = {q*price:,}원' for n,q,price in materials))
        register_document(db,p,'발주 입고 및 진행 현황','구매·조달',f'생성 기준일 {today}. 이후 화면에서 수정한 내용은 이 문서에 자동 반영되지 않습니다.\n테스트 시나리오 {scenario}\n'+'\n'.join(po_text)+(f'\n완료 정산 실제 원가 {actual:,}원' if actual is not None else '\n진행 중이며 최종 정산 전입니다.'))
        db.add(OperationAudit(project_id=p.id,actor=ACTOR,action='sample.flow.created',entity_id=p.id,details={'batch':BATCH,'scenario':scenario,'as_of':str(today),'synthetic':True}))
        db.flush()
        filters=dict(project_id=p.id,include_synthetic=True,page_size=100)
        orders=order_rows(db,ProcurementFilters(**filters));history=material_history(db,MaterialHistoryFilters(**filters))
        assert orders['total']==5
        assert sum(len(r['usages'] or []) for r in history['items'])==history['total']
        assert all(Decimal(r['remaining'])>=0 for r in history['items'])
        assert order_rows(db,ProcurementFilters(project_id=p.id))['total']==0
        assert quote.snapshot and quote.total_amount==quote.snapshot['totals']['total_amount']
        reports.append({'id':p.id,'code':code,'scenario':scenario,'quote_id':quote.id,'contract':quote.total_amount,'orders':5,'receipts':history['total'],'created':True})
    return reports


def main():
    engine=make_engine()
    if engine.url.host not in ('localhost','127.0.0.1',None): raise RuntimeError('Local development DB only.')
    with Session(engine) as db,db.begin(): reports=seed(db)
    print(json.dumps(reports,ensure_ascii=False,indent=2))

if __name__=='__main__': main()
