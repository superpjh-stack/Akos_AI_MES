"""Live local integration check. Credentials are JSON on stdin, never logged."""
import hashlib
import json
import sys
import time
from pathlib import Path
import httpx


def main():
    credentials=json.load(sys.stdin)
    out=Path('output/cloud-foundation-check');out.mkdir(parents=True,exist_ok=True)
    results=[]
    def check(name,condition):
        results.append({'name':name,'passed':bool(condition)})
        if not condition:raise AssertionError(name)
    with httpx.Client(base_url='http://127.0.0.1:8511',timeout=30) as c:
        login=c.post('/api/auth/login',json=credentials);login.raise_for_status()
        c.headers['Authorization']='Bearer '+login.json()['token']
        try:
            projects=c.get('/api/platform/projects?include_synthetic=true');projects.raise_for_status()
            raw=projects.json();rows=raw if isinstance(raw,list) else raw.get('projects',raw.get('items',[]))
            p=next(p for p in rows if p['project_code']=='ACOS-QA100-001')
            check('대상은 기존 가상 프로젝트',p['is_synthetic'])
            pid=p['id']
            before=c.get('/api/platform/overview').json()
            files=[(f'cloud-local-sample-{i:03}.txt',f'[SYNTHETIC] ACOS cloud local batch test {i:03}\nProject: ACOS-QA100-001\nMotor count: {i}\nNot approved for production.'.encode()) for i in range(1,100)]
            # Intentionally unsupported image: failure must stay visible, not disappear.
            files.append(('cloud-local-ocr-required.png',b'ACOS synthetic unsupported image for failure visibility'))
            manifest=[{'filename':name,'byte_size':len(content),'sha256':hashlib.sha256(content).hexdigest()} for name,content in files]
            data={'name':'[샘플] 클라우드 구조 로컬 수집 100개','category':'기타','request_key':'acos-cloud-local-live-check-v1','files':manifest}
            response=c.post(f'/api/library/projects/{pid}/batches',json=data);response.raise_for_status();batch=response.json();bid=batch['id']
            retry=c.post(f'/api/library/projects/{pid}/batches',json=data);retry.raise_for_status()
            check('동일 수집 요청은 같은 작업 반환',retry.json()['id']==bid)
            for item,(name,content) in zip(batch['items'],files):
                if item['version_id']:continue
                r=c.post(f"/api/library/batches/{bid}/items/{item['id']}/file",files={'file':(name,content)})
                r.raise_for_status()
            first=batch['items'][0]
            r=c.post(f"/api/library/batches/{bid}/items/{first['id']}/file",files={'file':files[0]});r.raise_for_status()
            check('완료 파일 재전송은 성공으로 재응답',r.json()['received'])
            deadline=time.monotonic()+240
            while True:
                r=c.get(f'/api/library/batches/{bid}');r.raise_for_status();batch=r.json();s=batch['summary']
                if s['ready']+s['failed']==100 or time.monotonic()>deadline:break
                time.sleep(1)
            check('100개 원본 수신 추적',s['total']==s['received']==100)
            check('독립 워커 99개 텍스트 추출 완료',s['ready']==99)
            check('미지원 자료 1개 실패 표시',s['failed']==1)
            check('미검수 자료 검색 게시 방지',s['approved']==s['searchable']==0)
            overview=c.get(f'/api/library/projects/{pid}/batches').json()
            check('독립 로컬 워커 응답',overview['runtime']['worker_mode']=='independent' and overview['runtime']['storage']=='local' and overview['runtime']['active_workers']>=1)
            first=c.get(f"/api/library/versions/{batch['items'][0]['version_id']}/original")
            check('원본 다운로드 해시 보존',first.status_code==200 and hashlib.sha256(first.content).hexdigest()==manifest[0]['sha256'])
            check('실제 운영 KPI 유지',c.get('/api/platform/overview').json()==before)
            report={'project_id':pid,'batch_id':bid,'url':f'http://127.0.0.1:8511/projects/{pid}?tab=documents',
                'runtime':overview['runtime'],'summary':s,'checks':results,
                'limitations':['실제 AWS 연결·10TB 처리량 검증 아님','100개는 가상 문서이며 자동 승인하지 않음','OCR·의미 검색·LLM 답변은 후속']}
            (out/'result.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
            print(json.dumps(report,ensure_ascii=False,indent=2))
        finally:
            c.post('/api/auth/logout')


if __name__=='__main__':main()
