"""Add linked synthetic master data without overwriting existing records."""
import json
from datetime import datetime, timedelta, timezone
from sqlalchemy import select, func, text
from sqlalchemy.orm import Session
from app.db.session import make_engine
from app.db.models import Project, User, SecurityAudit, DocumentVersion, ProjectDocument
from app.db.workspace_models import MasterCode, QualityStandard, WorkStandard
from app.api.workspace.master_contracts import MasterFilters
from app.services.workspace.master import list_rows
from app.services import operations
from scripts.seed_linked_projects_demo import register_document, SCENARIOS

BATCH='SAMPLE-MASTER-V1'
PREFIX='SAMPLE-MASTER-'
ACTOR='기준정보 테스트 샘플'


def seed(db):
    db.execute(text('select pg_advisory_xact_lock(hashtextextended(:key,0))'),{'key':BATCH})
    if db.scalar(select(SecurityAudit.id).where(SecurityAudit.action=='sample.master.created',SecurityAudit.target==BATCH)):
        return {'created':False,'message':'Existing batch preserved; no user edits overwritten.'}
    for model in (MasterCode,QualityStandard,WorkStandard):
        if db.scalar(select(model.id).where(model.code.startswith(PREFIX)).limit(1)):
            raise RuntimeError('Unmarked existing sample data found; inspect before retry.')
    projects=[]
    for i in range(1,11):
        p=db.scalar(select(Project).where(Project.project_code==f'SAMPLE-FLOW-{i:02}'))
        if p is None or not p.is_synthetic: raise RuntimeError('Linked synthetic projects 01–10 are required.')
        projects.append(p)
    u=db.scalar(select(User).where(User.username=='sample-master-author'))
    if not u:
        u=User(username='sample-master-author',display_name=ACTOR,role='viewer',active=False,password_hash='!disabled-sample-account');db.add(u);db.flush()
    if u.active or u.role!='viewer': raise RuntimeError('Sample attribution account must remain disabled.')
    db.info['principal']=User(id=u.id,username=u.username,display_name=ACTOR,role='admin')
    db.info['allowed_projects']=None
    today=operations.today();now=datetime.now(timezone.utc)
    for i,p in enumerate(projects,1):
        product=f'{PREFIX}ITEM-{i:02}';process=f'{PREFIX}PROC-{i:02}';equipment=f'{PREFIX}EQ-{i:02}'
        name=SCENARIOS[i-1][0]
        for group,code,label,spec,unit in [('item',product,name,f'{p.project_code} 시험용 제품','SET'),('process',process,f'{name} 조립·검사','준비 → 조립 → 배선 → 검사 → 인계','공정'),('equipment',equipment,f'{name} 시험설비',f'{p.project_code} / 가상 작업장','대')]:
            db.add(MasterCode(group=group,code=code,label=f'[샘플] {label}',specification=spec+' · 실무 사용 금지',unit=unit,active=i!=10,version=1,is_synthetic=True))
        lower=10+i;upper=20+i
        for suffix,label,judgment,unit,lo,hi in [('TORQUE','체결 토크','numeric','N·m',lower,upper),('WIDTH','조립 폭','numeric','mm',99.5,100.5),('SAFETY','안전 커버 고정·손상 여부','pass_fail',None,None,None)]:
            qcode=f'{PREFIX}Q-{i:02}-{suffix}'
            valid_from=today-timedelta(days=60)
            valid_to=today-timedelta(days=1) if i==9 else None
            common=dict(code=qcode,name=f'[샘플] {name} {label}',product_code=product,judgment_type=judgment,unit=unit,
                        lower=lo,upper=hi,approved_by=ACTOR,valid_from=valid_from,valid_to=valid_to,is_synthetic=True,active=i!=10,
                        deactivated_at=now if i==10 else None)
            db.add(QualityStandard(**common,revision=1,version=1))
            if suffix=='TORQUE' and i<=4:
                changed=common|{'lower':lower+1,'upper':upper-1,'valid_from':today+timedelta(days=7) if i==4 else today-timedelta(days=3),'valid_to':None}
                db.add(QualityStandard(**changed,revision=2,version=2))
        steps=[
          {'instruction':'작업 지시와 제품·부품 식별을 확인한다.','condition':f'제품 {product}, 설비 {equipment}','check_item':'해당 프로젝트와 도면 개정 일치 여부'},
          {'instruction':'설비 전원을 차단하고 지그와 공구 상태를 확인한다.','condition':'가상 교육용 절차이며 실제 작업은 현장 안전 절차에 따른다.','check_item':'가드·비상 정지·작업 공간 이상 여부'},
          {'instruction':'부품을 지그에 고정하고 지정 순서로 체결한다.','condition':f'샘플 체결 토크 {lower}~{upper} N·m','check_item':f'체결 누락 및 {PREFIX}Q-{i:02}-TORQUE 적용 개정 확인'},
          {'instruction':'조립 폭과 안전 커버 상태를 확인한다.','condition':'샘플 조립 폭 99.5~100.5 mm','check_item':'치수 범위, 커버 고정 및 외관 손상 여부'},
          {'instruction':'시험 결과와 이상 사항을 기록하고 다음 작업자에게 인계한다.','condition':'실제 생산실적을 생성하지 않는 테스트 자료','check_item':'부품 LOT 및 검사 기록 누락 여부'},
        ]
        body=f'연결 프로젝트 {p.project_code}\n제품 코드 {product}\n공정 코드 {process}\n설비 코드 {equipment}\n\n'+'\n\n'.join(f'{n}. {s["instruction"]}\n조건: {s["condition"]}\n점검: {s["check_item"]}' for n,s in enumerate(steps,1))
        register_document(db,p,'[기준정보 샘플] 작업표준 원본','제작·조립',body)
        version=db.scalar(select(DocumentVersion).join(ProjectDocument,ProjectDocument.id==DocumentVersion.document_id).where(ProjectDocument.project_id==p.id,ProjectDocument.title=='[기준정보 샘플] 작업표준 원본').order_by(DocumentVersion.id.desc()))
        assert version
        draft=i in (6,7)
        common=dict(code=f'{PREFIX}STD-{i:02}',process_code=process,product_code=product,ordered_steps=steps,document_version_id=version.id,
                    status='draft' if draft else 'approved',effective_on=None if i==7 else today+timedelta(days=7) if i==8 else today-timedelta(days=30),
                    approved_by=None if draft else ACTOR,approved_at=None if draft else now,active=i!=10,deactivated_at=now if i==10 else None,is_synthetic=True)
        db.add(WorkStandard(**common,revision=1,version=1))
        if i<=3:
            revised=[dict(s) for s in steps]
            revised[2]['condition']=f'샘플 개정 체결 토크 {lower+1}~{upper-1} N·m'
            updated=common|{'ordered_steps':revised,'status':'draft' if i==2 else 'approved','effective_on':today+timedelta(days=7) if i==3 else today-timedelta(days=2),'approved_by':None if i==2 else ACTOR,'approved_at':None if i==2 else now}
            db.add(WorkStandard(**updated,revision=2,version=2))
    db.flush()
    counts={model.__tablename__:db.scalar(select(func.count()).select_from(model).where(model.code.startswith(PREFIX))) for model in (MasterCode,QualityStandard,WorkStandard)}
    assert counts=={'master_code':30,'quality_standard':34,'work_standard':13},counts
    for kind in ('codes','quality','standards'):
        visible=list_rows(db,kind,MasterFilters(include_synthetic=True,page_size=100))
        assert any(r['code'].startswith(PREFIX) for r in visible['items'])
        hidden=list_rows(db,kind,MasterFilters(code=f'{PREFIX}'+{'codes':'ITEM-01','quality':'Q-01-TORQUE','standards':'STD-01'}[kind]))
        assert hidden['total']==0
    current=list_rows(db,'standards',MasterFilters(code=f'{PREFIX}STD-02',include_synthetic=True,applied_on=today))
    assert current['total']==1 and current['items'][0]['revision']==1
    future=list_rows(db,'standards',MasterFilters(code=f'{PREFIX}STD-03',include_synthetic=True,applied_on=today))
    assert future['total']==1 and future['items'][0]['revision']==1
    db.add(SecurityAudit(actor=ACTOR,action='sample.master.created',target=BATCH,details={'is_synthetic':True,'counts':counts,'documents':10,'as_of':str(today)}))
    return {'created':True,'counts':counts,'documents':10,'projects':[p.id for p in projects],'as_of':str(today)}


def main():
    engine=make_engine()
    if engine.url.host not in ('localhost','127.0.0.1',None): raise RuntimeError('Local database only.')
    with Session(engine) as db,db.begin():report=seed(db)
    print(json.dumps(report,ensure_ascii=False,indent=2))

if __name__=='__main__':main()
