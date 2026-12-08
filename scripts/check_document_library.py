"""Live document smoke test on the existing synthetic QA project; credentials via stdin."""
import hashlib
import io
import json
import sys
import time
from pathlib import Path

import httpx
from openpyxl import Workbook
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject,NameObject,DictionaryObject

OUT=Path('output/document-library-check')


def main():
    creds=json.load(sys.stdin)
    OUT.mkdir(parents=True,exist_ok=True)
    results=[]
    def check(name,condition):
        assert condition,name
        results.append({'check':name,'result':'PASS'})
    with httpx.Client(base_url='http://127.0.0.1:8511/api',timeout=60) as c:
        def api(method,path,**kw):
            r=c.request(method,path,**kw);r.raise_for_status();return r
        login=api('POST','/auth/login',json=creds).json();c.headers['Authorization']='Bearer '+login['token']
        try:
            projects=api('GET','/platform/projects?include_synthetic=true').json()
            p=next(p for p in projects if p['project_code']=='ACOS-QA100-001')
            assert p['is_synthetic'];pid=p['id']
            before=api('GET','/platform/overview').json()
            def upload(content,filename,title,doc=None):
                data={'title':title,'category':'설계·BOM'}
                if doc:data['document_id']=doc
                r=api('POST',f'/library/projects/{pid}/documents',data=data,files={'file':(filename,content)}).json()
                return r
            def wait(vid):
                for _ in range(60):
                    d=api('GET',f'/library/versions/{vid}').json()
                    if d['run']['status']=='failed':raise AssertionError(d['run']['error'])
                    if d['run']['status']=='ready':return d
                    time.sleep(1)
                raise AssertionError('worker timeout')
            def approve(d):
                if d['review_status']=='approved':return
                for e in d['elements']:
                    api('PUT',f'/library/versions/{d["id"]}/elements/{e["id"]}',json={'text':e['text'],'checked':True,'edit_version':e['edit_version']})
                api('POST',f'/library/versions/{d["id"]}/review',json={'action':'approve','run_id':d['run']['id'],'comment':'가상 샘플 원본·셀 대조 기능 검증 완료'})
            wb=Workbook();ws=wb.active;ws.title='DRIVE-BOM'
            ws.append(['샘플 자료 — 실제 제조·발주에 사용하지 않음'])
            ws.append(['부품번호','품명','수량','단위','비고'])
            ws.append(['SAMPLE-MOTOR-001','샘플 기어드 모터',4,'EA','검수 기능 시험'])
            ws.append(['SAMPLE-SENSOR-001','샘플 센서',2,'EA','원본 위치 추적 시험'])
            buf=io.BytesIO();wb.save(buf);content=buf.getvalue()
            # Reuse the original test blob on rerun (xlsx ZIP timestamps would otherwise change).
            f=OUT/'sample-bom-rev01.xlsx'
            if f.exists():content=f.read_bytes()
            else:f.write_bytes(content)
            first=upload(content,'sample-bom-rev01.xlsx','[샘플] AI Ready 구매 BOM')
            v1=first['version']['id'];doc=first['version']['document_id']
            d=wait(v1);check('Excel 비동기 추출·원본 셀 위치',any(e['location'].get('sheet')=='DRIVE-BOM' and e['location'].get('row')==3 for e in d['elements']))
            check('동일 원본 중복 방지',upload(content,'sample-bom-rev01.xlsx','[샘플] AI Ready 구매 BOM')['duplicate'])
            approve(d)
            pack=api('GET',f'/library/versions/{v1}/package').json()
            check('승인 JSON 출처·검수값',pack['schema']=='acos.ai-ready.v1' and all(e['checked'] for e in pack['elements']))
            (OUT/'approved-bom.ai-ready.json').write_text(json.dumps(pack,ensure_ascii=False,indent=2))
            check('원본 무결성',hashlib.sha256(api('GET',f'/library/versions/{v1}/original').content).hexdigest()==pack['document']['original_sha256'])
            ws['C3']=6;buf=io.BytesIO();wb.save(buf);content2=buf.getvalue()
            f=OUT/'sample-bom-rev02.xlsx'
            if f.exists():content2=f.read_bytes()
            else:f.write_bytes(content2)
            v2=upload(content2,'sample-bom-rev02.xlsx','[샘플] AI Ready 구매 BOM',doc)['version']['id']
            d2=wait(v2);check('새 개정 원본·검수 분리',d2['revision']==2 and d2['review_status']=='draft' and d2['checked_elements']==0)
            hits=api('GET',f'/library/projects/{pid}/search?q=SAMPLE-MOTOR-001').json()['hits']
            check('승인된 개정만 검색',any(h['version_id']==v1 for h in hits) and all(h['version_id']!=v2 for h in hits))
            w=PdfWriter();page=w.add_blank_page(600,800)
            font=DictionaryObject({NameObject('/Type'):NameObject('/Font'),NameObject('/Subtype'):NameObject('/Type1'),NameObject('/BaseFont'):NameObject('/Helvetica')})
            page[NameObject('/Resources')]=DictionaryObject({NameObject('/Font'):DictionaryObject({NameObject('/F1'):w._add_object(font)})})
            stream=DecodedStreamObject();stream.set_data(b'BT /F1 14 Tf 50 720 Td (ACOS SAMPLE REQUIREMENT - QA ONLY) Tj 0 -30 Td (SAMPLE-MOTOR-001 quantity 4 EA.) Tj 0 -30 Td (Not an approved manufacturing specification.) Tj ET')
            page[NameObject('/Contents')]=w._add_object(stream)
            buf=io.BytesIO();w.write(buf);pdf=buf.getvalue();(OUT/'sample-requirement.pdf').write_bytes(pdf)
            pv=upload(pdf,'sample-requirement.pdf','[샘플] 고객 요구사항 PDF')['version']['id']
            pd=wait(pv);check('PDF 페이지 추출',pd['elements'][0]['location']=={'page':1});approve(pd)
            check('실제 운영 KPI 불변',before==api('GET','/platform/overview').json())
            check('샘플 프로젝트 수 유지',len([x for x in projects if x['project_code'].startswith('ACOS-QA100-')])==100)
            report={'url':f'http://127.0.0.1:8511/projects/{pid}?tab=documents','project_code':p['project_code'],'versions':{'bom_approved':v1,'bom_draft':v2,'pdf_approved':pv},'results':results}
            (OUT/'result.json').write_text(json.dumps(report,ensure_ascii=False,indent=2));print(json.dumps(report,ensure_ascii=False))
        finally:api('POST','/auth/logout')


if __name__=='__main__':main()
