"""Create a repeatable local batch of 100 synthetic substitute proposals and text evidence."""
from collections import Counter
from datetime import datetime, timezone
from hashlib import sha256
from uuid import uuid4
import json
from sqlalchemy import select
from sqlalchemy.orm import Session
from app import config
from app.db.session import make_engine
from app.db.models import Project, DocumentVersion, ProjectDocument, DocumentRun, DocumentElement, DocumentReview, OperationAudit, User
from app.db.workspace_models import MasterCode, MaterialSubstitute
from app.documents import storage
from app.api.workspace.procurement_contracts import ProcurementFilters
from app.services.workspace.procurement_queries import substitutes
from scripts.seed_procurement_demo import CODE, ACTOR, MATERIALS, SUPPLIERS

PREFIX = 'SAMPLE-SUB-'
SPECS = ['750W / 220V / 축경 19mm', '직경 60mm / 길이 500mm', '40×40mm / 길이 2m',
         '피치 12.7mm / 탄소강', 'M12 / 검출거리 4mm / PNP', '0.75㎟ / 4심 / 300V',
         '폭 20mm / 길이 800mm', '내경 25mm / 외경 52mm', '보어 32mm / 스트로크 100mm', '24V DC / DIN 레일']


def main():
    engine = make_engine()
    if engine.url.host not in ('localhost', '127.0.0.1', None) or config.DOCUMENT_STORAGE != 'local':
        raise RuntimeError('Local development DB and local document storage required.')
    with Session(engine) as db, db.begin():
        project = db.scalar(select(Project).where(Project.project_code == CODE))
        if project is None:
            project = Project(project_code=CODE, name='[샘플] 구매·자재·납기 통합 체험 100건', customer='샘플 제조기업', industry='자동차', status='active', is_synthetic=True)
            db.add(project); db.flush()
        assert project.is_synthetic
        existing = list(db.scalars(select(MaterialSubstitute).where(MaterialSubstitute.project_id == project.id, MaterialSubstitute.original_code.startswith(PREFIX))))
        created = not existing
        if created:
            now = datetime.now(timezone.utc)
            for i in range(100):
                category = i % 10
                name, unit = MATERIALS[category]
                original_code = f'{PREFIX}ORG-{category+1:02}'
                original = db.scalar(select(MasterCode).where(MasterCode.group == 'item', MasterCode.code == original_code))
                if original is None:
                    original = MasterCode(group='item', code=original_code, label=f'[샘플 원품] {name}', specification=SPECS[category], unit=unit, is_synthetic=True)
                    db.add(original); db.flush()
                candidate_code = f'{PREFIX}ALT-{i+1:03}'
                assert db.scalar(select(MasterCode.id).where(MasterCode.group == 'item', MasterCode.code == candidate_code)) is None
                status = 'proposed' if i < 50 else 'approved' if i < 80 else 'rejected'
                variant = ['동일 기본 규격 / 커넥터 형상 변경', '동일 기본 규격 / 장착 브래킷 조정 필요', '동일 기본 규격 / 재질 확인 필요', '동일 기본 규격 / 케이블 길이 변경'][i % 4]
                comparison = f'[샘플] {name}: {variant}. 치수·체결·전기 사양 확인과 시운전 결과를 검토해야 합니다. 실제 호환성 검증 결과가 아닙니다.'
                candidate = MasterCode(group='item', code=candidate_code, label=f'[샘플 후보 {i+1:03}] {name}', specification=SPECS[category] + ' / ' + variant, unit=unit, is_synthetic=True)
                db.add(candidate); db.flush()
                review_note = None if status == 'proposed' else '[샘플 검토] 비교 절차 체험용 승인. 실제 사용 승인 아님.' if status == 'approved' else '[샘플 검토] 체결·전기 사양 확인 자료 부족으로 반려.'
                content = f'''[샘플 전용] 대체품 비교 근거 {i+1:03}
실제 설계·구매·생산에 적용할 수 없는 화면 체험용 가상 자료입니다.
원품: {original_code} / {name} / {SPECS[category]}
후보: {candidate_code} / {candidate.specification}
공급사: {SUPPLIERS[category]}
비교 근거: {comparison}
체험 시나리오: {status}
검토 의견: {review_note or '담당자 검토 대기'}
확인 항목: 설치 치수, 체결부, 전원, 정격, 재질, 시운전 결과.
'''
                binary = content.encode('utf-8')
                document = ProjectDocument(project_id=project.id, title=f'[샘플] 대체품 비교 근거 {i+1:03}', category='specification', is_synthetic=True)
                db.add(document); db.flush()
                version = DocumentVersion(project_id=project.id, document_id=document.id, revision=1,
                    filename=f'샘플_대체품_비교근거_{i+1:03}.txt', extension='.txt', storage_key=f'samples/substitutes/{uuid4().hex}.txt',
                    sha256=sha256(binary).hexdigest(), byte_size=len(binary), uploaded_by=ACTOR,
                    review_status='withdrawn' if i >= 90 else 'approved', is_synthetic=True)
                db.add(version); db.flush()
                ref = storage.put(version.storage_key, binary)
                storage.attach(db, version, ref)
                run = DocumentRun(project_id=project.id, version_id=version.id, status='ready', started_at=now, completed_at=now, parser_version='sample-text-v1', warnings=['샘플 자료'], is_synthetic=True)
                db.add(run); db.flush()
                db.add(DocumentElement(project_id=project.id, run_id=run.id, ordinal=1, kind='text', location={'line': 1}, original_text=content, checked=True, is_synthetic=True))
                db.add(DocumentReview(project_id=project.id, version_id=version.id, run_id=run.id, actor=ACTOR, action=version.review_status, comment='[샘플] 화면 체험용 문서 상태', is_synthetic=True))
                db.add(MaterialSubstitute(project_id=project.id, original_id=original.id, candidate_id=candidate.id,
                    original_code=original_code, candidate_code=candidate_code, original_spec=original.specification,
                    candidate_spec=candidate.specification, supplier=SUPPLIERS[category], spec_comparison=comparison,
                    evidence_document_version_id=version.id, status=status, recorded_by=ACTOR,
                    reviewer='샘플 검토자' if status != 'proposed' else None, reviewed_at=now if status != 'proposed' else None,
                    review_note=review_note, is_synthetic=True))
            db.add(OperationAudit(project_id=project.id, actor=ACTOR, action='sample.substitutes.created', entity_id=project.id, details={'synthetic': True, 'proposals': 100, 'evidence_documents': 100}))
            db.flush()
        db.info['principal'] = User(username='sample-verifier', role='admin', display_name=ACTOR)
        db.info['allowed_projects'] = None
        page = substitutes(db, ProcurementFilters(project_id=project.id, material=PREFIX, include_synthetic=True, page_size=100))
        assert page['total'] == 100 and len(page['items']) == 100
        assert all(row['is_synthetic'] for row in page['items'])
        assert substitutes(db, ProcurementFilters(project_id=project.id, material=PREFIX))['total'] == 0
        for row in page['items']:
            version = db.get(DocumentVersion, row['evidence_document_version_id'])
            assert sha256(storage.local_path(version.storage_key).read_bytes()).hexdigest() == version.sha256
        report = {'created': created, 'project_id': project.id, 'proposals': page['total'], 'status_counts': dict(Counter(row['status'] for row in page['items'])), 'verified_evidence_files': 100}
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
