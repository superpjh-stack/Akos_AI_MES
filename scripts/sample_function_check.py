"""Create 100 clearly synthetic workflow projects and check the live local API.
Credentials are read from stdin as JSON; never written to output or reports.
Reruns resume this named sample set without creating more projects.
"""
import io
import json
import sys
from collections import Counter
from datetime import date, timedelta, datetime, timezone
from pathlib import Path

import httpx
from openpyxl import load_workbook

PREFIX = 'ACOS-QA100-'
OUT = Path('output/functional-test')
results = []


def check(name, condition, detail=''):
    results.append({'feature': name, 'result': 'PASS' if condition else 'FAIL', 'detail': detail})
    if not condition:
        print('FAIL:', name, detail, flush=True)


def main():
    credentials = json.load(sys.stdin)
    OUT.mkdir(parents=True, exist_ok=True)
    with httpx.Client(base_url='http://127.0.0.1:8511/api', timeout=120) as c:
        def req(method, path, data=None, expected=(200, 201)):
            r = c.request(method, path, json=data) if data is not None else c.request(method, path)
            if r.status_code not in expected:
                raise RuntimeError(f'{method} {path}: {r.status_code} {r.text[:400]}')
            return r
        check('인증 없이 업무 조회 차단', c.get('/platform/overview').status_code == 401)
        login = req('POST', '/auth/login', credentials).json()
        c.headers['Authorization'] = 'Bearer ' + login['token']
        try:
            check('관리자 로그인', login['user']['role'] == 'admin')
            before = req('GET', '/platform/overview').json()
            real_before = req('GET', '/platform/projects').json()
            today = date.fromisoformat(before['as_of'])
            ds_before = req('GET', '/models/dataset').json()
            model_before = req('GET', '/models/active').json()
            existing = {p['project_code']: p for p in req('GET', '/platform/projects?include_synthetic=true').json()}
            types = ['Conveyor', 'Lifter', 'Diverter', 'AGV', 'Manual Port']
            industries = ['자동차', '2차전지', 'FPD/반도체', '사료/물류', '기타']
            ids = []
            for i in range(1, 101):
                code = f'{PREFIX}{i:03d}'
                p = existing.get(code)
                if p is None:
                    p = req('POST', '/platform/projects', {'project_code': code, 'name': f'[샘플] {types[(i-1)%5]} 자동화 프로젝트 {i:03d}',
                        'customer': f'[샘플] 고객사 {(i-1)%10+1:02d}', 'industry': industries[(i-1)%5],
                        'is_synthetic': True, 'recorded_by': '샘플 기능검증'}).json()
                if not p['is_synthetic']:
                    raise RuntimeError(f'{code}: 실제 프로젝트와 코드 충돌; 변경하지 않음')
                pid = p['id']; ids.append(pid)
                detail = req('GET', f'/platform/projects/{pid}').json()
                if not detail['quotes']:
                    quote = req('POST', '/quotes', {'project_id': pid, 'project': {'requested_days': 30+i%20},
                        'items': [{'name': f'샘플 {types[(i-1)%5]}', 'equipment_type': types[(i-1)%5],
                            'quantity': 1+i%4, 'width_mm': 1000+i*5, 'length_mm': 2000+i*10, 'payload_ton': .5+i%3,
                            'lines': [{'category':'material','name':'샘플 구동 모듈','quantity':2,'unit_price':500000+i*1000},
                                      {'category':'labor','name':'샘플 조립 공수','quantity':5+i%10,'unit_price':250000,'labor_kind':'assembly'}]}],
                        'remarks': '기능 검증용 가상 데이터. 실제 계약·제조 실적 아님.'}).json()
                else:
                    quote = req('GET', f"/quotes/{min(detail['quotes'],key=lambda q:q['version'])['id']}").json()
                qid = quote['id']
                if i <= 10 and not quote['prediction']:
                    prediction = req('POST', f'/quotes/{qid}/predict').json()
                    check(f'{code} AI 원가·납기 예측', prediction['cost']['pred'] > 0 and prediction['days']['pred'] > 0)
                if i%2==0 and quote['status']=='draft':
                    quote = req('POST', f'/quotes/{qid}/confirm', {'confirmed_by':'샘플 기능검증'}).json()
                check(f'{code} 견적 연결·금액', quote['project_id']==pid and quote['totals']['total_amount']>0)
                mode=i%6
                ordered=today-timedelta(days=20)
                needed=today+timedelta(days=5) if mode in (0,1,2,4) else today-timedelta(days=5)
                promised=None if mode==2 else needed+timedelta(days=2 if mode==1 else -1)
                purchase = next((x for x in detail['purchases'] if x['reference']=='SAMPLE-PO-01'),None)
                if purchase is None:
                    purchase=req('POST',f'/platform/projects/{pid}/purchases',{'reference':'SAMPLE-PO-01','material':f'[샘플] 구동부품 {i:03d}',
                        'supplier':f'[샘플] 공급사 {(i-1)%8+1:02d}','quantity':'10.500','unit':'EA',
                        'ordered_on':ordered.isoformat(),'needed_on':needed.isoformat(),
                        'promised_on':promised.isoformat() if promised else None,'recorded_by':'샘플 기능검증'}).json()
                for ref, qty in ([('SAMPLE-GR-01','4.250'),('SAMPLE-GR-02','6.250')] if mode in (4,5) else [('SAMPLE-GR-01','4.250')] if mode==0 else []):
                    if not any(x['reference']==ref for x in purchase['receipts']):
                        purchase=req('POST',f"/platform/purchases/{purchase['id']}/receipts",{'reference':ref,'quantity':qty,'received_on':today.isoformat(),'lot':f'SAMPLE-LOT-{i:03d}-{ref[-2:]}','recorded_by':'샘플 기능검증'}).json()
                f = next((x for x in detail['fat'] if x['previous_id'] is None and x['item_code']=='SAMPLE-FAT-01'),None)
                if f is None:
                    f=req('POST',f'/platform/projects/{pid}/fat',{'item_code':'SAMPLE-FAT-01','standard':'샘플 무부하 동작 시험 v1','tested_on':today.isoformat(),
                        'result':'FAIL' if i%3 else 'PASS','issue':'[샘플] 구동부 간섭' if i%3 else '', 'action':'','previous_id':None,'recorded_by':'샘플 기능검증'}).json()
                if i%3==2 and not any(x['previous_id']==f['id'] for x in detail['fat']):
                    req('POST',f'/platform/projects/{pid}/fat',{'item_code':f['item_code'],'standard':f['standard'],'tested_on':today.isoformat(),
                        'result':'PASS','issue':'','action':'[샘플] 간섭부 수정 후 확인','previous_id':f['id'],'recorded_by':'샘플 기능검증'})
                final=req('GET',f'/platform/projects/{pid}').json()
                expected_risk=['일정 내','지연 예상','납기 미확인','납기 초과','입고 완료','지연 입고'][mode]
                check(f'{code} 구매·입고·납기 분류', final['purchases'][0]['risk']==expected_risk, expected_risk)
                latest=[x for x in final['fat'] if x['is_latest']]
                check(f'{code} FAT·재시험', len(latest)==1 and latest[0]['result']==('FAIL' if i%3==1 else 'PASS'))
                if i%20==0: print(f'샘플 프로젝트 {i}/100 준비 및 연결 검증',flush=True)
            # Boundary checks operate only on this sample set, and must not add business records.
            d=req('GET',f'/platform/projects/{ids[0]}').json();po=d['purchases'][0];f=d['fat'][0];qid=d['quotes'][0]['id']
            count_before=(len(po['receipts']),len(d['fat']),len(d['audit']))
            check('중복 프로젝트 거부', c.post('/platform/projects',json={**{k:d['project'][k] for k in ['project_code','name','customer','industry','is_synthetic']},'recorded_by':'검증'}).status_code==409)
            body={'reference':'QA-REJECT','quantity':'999','received_on':today.isoformat(),'lot':'QA-REJECT','recorded_by':'검증'}
            check('초과 입고 거부',c.post(f"/platform/purchases/{po['id']}/receipts",json=body).status_code==409)
            check('미래 입고 거부',c.post(f"/platform/purchases/{po['id']}/receipts",json=body|{'quantity':'1','received_on':(today+timedelta(days=1)).isoformat()}).status_code==400)
            check('0 수량 거부',c.post(f"/platform/purchases/{po['id']}/receipts",json=body|{'quantity':'0'}).status_code==422)
            check('FAIL 근거 누락 거부',c.post(f'/platform/projects/{ids[0]}/fat',json={'item_code':'REJECT','standard':'테스트','tested_on':today.isoformat(),'result':'FAIL','issue':'','recorded_by':'검증'}).status_code==422)
            after=req('GET',f'/platform/projects/{ids[0]}').json()
            check('실패 요청의 업무·감사 원자성',count_before==(len(after['purchases'][0]['receipts']),len(after['fat']),len(after['audit'])))
            quote=req('GET',f'/quotes/{qid}').json()
            updated=req('PUT',f'/quotes/{qid}',quote|{'remarks':'[샘플] 견적 수정·저장 기능 검증 완료'}).json()
            check('견적 수정 저장',updated['remarks']=='[샘플] 견적 수정·저장 기능 검증 완료')
            check('초안 Excel 출력 차단',c.get(f'/quotes/{qid}/export').status_code==409)
            confirmed=req('GET',f'/platform/projects/{ids[1]}').json()['quotes']
            cq=min(confirmed,key=lambda q:q['version'])['id']
            cqbody=req('GET',f'/quotes/{cq}').json()
            check('확정 견적 수정 차단',c.put(f'/quotes/{cq}',json=cqbody).status_code==409)
            exported=req('GET',f'/quotes/{cq}/export')
            wb=load_workbook(io.BytesIO(exported.content),data_only=True)
            check('확정 견적 Excel 생성·읽기',len(wb.sheetnames)>0,', '.join(wb.sheetnames))
            (OUT/'sample-quote.xlsx').write_bytes(exported.content)
            if len(confirmed)==1:
                revision=req('POST',f'/quotes/{cq}/revise').json()
            else:
                revision=req('GET',f"/quotes/{max(confirmed,key=lambda q:q['version'])['id']}").json()
            check('견적 개정과 원본 유지',revision['version']==2 and revision['status']=='draft' and req('GET',f'/quotes/{cq}').json()['status']=='confirmed')
            check('프로젝트 코드 검색',len(req('GET',f'/platform/purchases?project_code={PREFIX}001&include_synthetic=true').json())==1)
            check('시험일·결과 필터',all(x['result']=='FAIL' and x['tested_on']==today.isoformat() for x in req('GET',f'/platform/fat-results?project_code={PREFIX}&tested_on={today}&result=FAIL&include_synthetic=true').json()))
            for name,path in [('손익 집계','/analytics/profitability'),('견적 리스크','/analytics/risky-quotes'),('견적 소요시간','/analytics/quote-time'),('실적 비교','/analytics/prediction-vs-actual'),('모델 버전','/models'),('모델 학습자료','/models/dataset'),('계정 조회','/users'),('보안 이력','/security-audit'),('기준정보','/codes'),('서버 DB 연결','/health')]:
                check(name,req('GET',path).status_code==200)
            all_projects=req('GET','/platform/projects?include_synthetic=true').json()
            samples=[p for p in all_projects if p['project_code'].startswith(PREFIX)]
            check('샘플 정확히 100개·가상 표시',len(samples)==100 and all(p['is_synthetic'] for p in samples))
            check('실제 프로젝트 목록 불변',real_before==req('GET','/platform/projects').json())
            check('실제 운영 KPI 불변',before==req('GET','/platform/overview').json())
            check('운영 모델 무변경',model_before==req('GET','/models/active').json())
            check('실제 학습자료 수 불변',ds_before['learnable_real']==req('GET','/models/dataset').json()['learnable_real'])
            purchases=req('GET',f'/platform/purchases?project_code={PREFIX}&include_synthetic=true').json()
            fat=req('GET',f'/platform/fat-results?project_code={PREFIX}&include_synthetic=true&latest_only=false').json()
            summary={'projects':len(samples),'purchases':len(purchases),'receipts':sum(len(p['receipts']) for p in purchases),'fat_records':len(fat),'purchase_status':dict(Counter(p['risk'] for p in purchases)),'project_ids':ids,'prefix':PREFIX,'as_of':str(today)}
        finally:
            r=c.post('/auth/logout')
            check('로그아웃',r.status_code==200)
            check('로그아웃 토큰 재사용 차단',c.get('/auth/me').status_code==401)
    report={'generated_at':datetime.now(timezone.utc).isoformat(),'summary':summary,'results':results}
    (OUT/'live-api-results.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
    lines=['# 아코스 샘플 100개 기능 검증','',f'기준일: {today}', '', '실제 운영 서버 8511의 API를 호출했다. 브라우저 시각 검증 결과는 포함하지 않는다.','',f'샘플 프로젝트 {summary["projects"]}개 / 발주 {summary["purchases"]}개 / 입고 {summary["receipts"]}개 / FAT {summary["fat_records"]}개.','', '| 기능 | 결과 | 근거 |','|---|---|---|']
    lines += [f'| {r["feature"]} | {r["result"]} | {r["detail"]} |' for r in results]
    (OUT/'기능테스트결과.md').write_text('\n'.join(lines)+'\n')
    print(json.dumps({'summary':summary,'checks':len(results),'failed':sum(r['result']=='FAIL' for r in results)},ensure_ascii=False))
    if any(r['result']=='FAIL' for r in results):raise SystemExit(1)


if __name__=='__main__':main()
