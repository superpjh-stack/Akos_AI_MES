"""Extend the existing ten SAMPLE-FLOW projects transactionally; preserve reruns.

Run with --apply after backup. Default validates then rolls back. Production requires
--allow-production. No files, credentials, trained models or global ML weights change.
"""
import asyncio
import io
import argparse
import json
from datetime import datetime, timezone, timedelta
from dataclasses import asdict
from sqlalchemy import select, text, func, inspect
from sqlalchemy.orm import Session
from app.db.models import (Project, User, ProjectMember, Quote, Prediction, PurchaseOrder,
    GoodsReceipt, FatResult, OperationAudit, DocumentVersion, Setting, Base)
from app.db.workspace_models import (MasterCode, WorkStandard, WorkPlan, ProcessResult,
    WorkCondition, EquipmentObservation, AlarmEvent, QualityStandard, FatPrecheck,
    MaterialSubstitute, NotificationRule, Recommendation, KpiDefinition, KpiTarget,
    WorkspaceSettings)
from app.db.session import make_engine
from app.services import quotes
from app.api.workspace.agent_contracts import Ask, Review
from app.services.workspace.settings import DEFAULT_VALUES, setting_values
from app.services.workspace import agents, agent_recommendations
from app.api import ingestion
from app.documents import storage
from starlette.datastructures import UploadFile
from app.config import DEFAULTS

BATCH = 'SAMPLE-FULL-FLOW-V1'
ACTOR = '연계 샘플 보완'


def add(db, cls, **values):
    if hasattr(cls, 'is_synthetic'):
        values['is_synthetic'] = True
    row = cls(**values)
    db.add(row)
    db.flush()
    return row


def seed(db):
    db.execute(text('select pg_advisory_xact_lock(hashtextextended(:key,0))'), {'key': BATCH})
    projects = list(db.scalars(select(Project).where(Project.project_code.in_(
        [f'SAMPLE-FLOW-{i:02}' for i in range(1, 11)])).order_by(Project.project_code).with_for_update()))
    assert len(projects) == 10 and all(p.is_synthetic for p in projects)
    user = db.scalar(select(User).where(User.username == 'sample-flow-author'))
    assert user and not user.active and user.role == 'viewer'
    db.info['principal'] = User(id=user.id, username=user.username, display_name=ACTOR, role='admin', active=True)
    db.info['allowed_projects'] = None
    now = datetime.now(timezone.utc)
    # Materialize the already effective defaults without changing application behavior.
    if not db.get(Setting, 'quote'):
        db.add(Setting(key='quote', value=asdict(DEFAULTS)))
    if not db.get(WorkspaceSettings, 1):
        db.add(WorkspaceSettings(id=1, **DEFAULT_VALUES, version=1, updated_by=ACTOR, updated_at=now))
    definition = db.scalar(select(KpiDefinition).where(KpiDefinition.key == 'SAMPLE-FLOW-HOURS'))
    if not definition:
        definition = add(db, KpiDefinition, key='SAMPLE-FLOW-HOURS', name='[연계샘플] 작업 공수',
            formula_key='actual_hours', unit='h', direction='lower', active=True, updated_by=ACTOR, updated_at=now)
    created = []
    for n, p in enumerate(projects, 1):
        if db.scalar(select(OperationAudit.id).where(OperationAudit.project_id == p.id, OperationAudit.action == BATCH)):
            continue
        assert db.scalar(select(OperationAudit.id).where(OperationAudit.project_id == p.id, OperationAudit.action == 'sample.flow.created'))
        code = p.project_code
        common = dict(project_id=p.id, recorded_by=ACTOR)
        if not db.scalar(select(ProjectMember.id).where(ProjectMember.project_id == p.id, ProjectMember.user_id == user.id)):
            add(db, ProjectMember, project_id=p.id, user_id=user.id)
        versions = list(db.scalars(select(DocumentVersion).where(DocumentVersion.project_id == p.id).order_by(DocumentVersion.id)))
        assert len(versions) >= 3
        # Exercise the real ingestion API with existing verified bytes; uploads
        # deduplicate to existing versions and do not manufacture processing history.
        batch = ingestion.create_batch(p.id, ingestion.BatchIn(name=f'[연계샘플] {code} 자료 수집',
            request_key=f'{code}-FULL-FLOW-V1', category='기타',
            files=[dict(filename=v.filename, byte_size=v.byte_size, sha256=v.sha256) for v in versions[:3]]), db)
        for item, version in zip(batch['items'], versions[:3]):
            with storage.verified(db, version) as path:
                content = path.read_bytes()
            asyncio.run(ingestion.upload_item(batch['id'], item['id'], None,
                UploadFile(filename=version.filename, file=io.BytesIO(content)), db))
        equipment = f'FLOW-EQ-{n:02}'
        for group, value, label in [('equipment', equipment, '조립 설비'), ('process', f'{code}-ASSEMBLY', '조립 공정')]:
            if not db.scalar(select(MasterCode.id).where(MasterCode.group == group, MasterCode.code == value)):
                add(db, MasterCode, group=group, code=value, label=f'[연계샘플] {label}', active=True)
        standard = add(db, WorkStandard, code=f'{code}-STD', process_code='조립', product_code=code,
            ordered_steps=[{'instruction': 'LOT 및 입고 수량 확인'}, {'instruction': '체결 토크 20 N·m 적용'},
                           {'instruction': '안전 인터록 검사'}], document_version_id=versions[1].id,
            status='approved', effective_on=p.order_date, approved_by=ACTOR, approved_at=now)
        results = list(db.scalars(select(ProcessResult).where(ProcessResult.project_id == p.id).order_by(ProcessResult.id)))
        for r in results:
            assert r.is_synthetic
            if r.plan_id is None:
                plan = add(db, WorkPlan, **common, process_code=r.process_code, operator=r.operator,
                    equipment_code=r.equipment_code, part_code=r.part_code, planned_quantity=r.quantity,
                    unit=r.unit, planned_hours=r.hours, due_on=r.ended_at.date(), approved=True)
                r.plan_id = plan.id
        if not results:
            add(db, WorkPlan, **common, process_code='조립', operator='샘플 작업자', equipment_code=equipment,
                planned_quantity=5, unit='EA', planned_hours=20, due_on=now.date()+timedelta(days=14), approved=True)
        add(db, WorkCondition, **common, process_code='조립', equipment_code=equipment, parameter='체결 토크',
            value=20, unit='N·m', lower=18, upper=22, applied_on=p.order_date, standard_id=standard.id)
        observed = now-timedelta(hours=2+n)
        add(db, EquipmentObservation, **common, equipment_code=equipment, process_code='조립',
            observed_at=observed, state='idle' if n == 4 else 'stopped' if n == 7 else 'running',
            source='manual', work_hours=0 if n == 4 else 4)
        add(db, AlarmEvent, **common, equipment_code=equipment, code='SAMPLE-INSPECTION', severity='warning',
            source='manual', event_key=code+'-ALARM', occurred_at=observed-timedelta(minutes=30),
            cleared_at=observed if n != 7 else None, message='[가상샘플] 작업 전 안전 센서 확인')
        quality = add(db, QualityStandard, code=f'{code}-TORQUE', name='[연계샘플] 체결 토크', product_code=code,
            judgment_type='numeric', unit='N·m', lower=18, upper=22, valid_from=p.order_date, approved_by=ACTOR)
        # Completed projects get a completed corrective loop; active ones remain pending.
        tested = p.order_date+timedelta(days=50) if n >= 8 else now.date()-timedelta(days=2)
        fat = add(db, FatResult, **common, item_code=quality.code, product_code=code, standard='18~22 N·m',
            tested_on=tested, result='FAIL', issue='[가상샘플] 시험편 체결 토크 16 N·m', action='공구 보정 및 재검사')
        add(db, FatPrecheck, **common, item=quality.code, standard_revision_id=quality.id, source_fat_id=fat.id,
            assignee='샘플 품질담당', status='done' if n >= 8 else 'open',
            checked_at=datetime.combine(tested+timedelta(days=1), datetime.min.time(), tzinfo=timezone.utc) if n >= 8 else None,
            note='[가상샘플] 공구 설정과 기준 토크 확인')
        if n >= 8:
            add(db, FatResult, **common, item_code=quality.code, product_code=code, standard='18~22 N·m',
                tested_on=tested+timedelta(days=1), result='PASS', previous_id=fat.id, action='[가상샘플] 공구 보정 후 20 N·m')
        original = add(db, MasterCode, group='item', code=f'{code}-MOTOR', label='[연계샘플] 구동 모터', specification='도면 규격 참조', unit='EA')
        candidate = add(db, MasterCode, group='item', code=f'{code}-MOTOR-ALT', label='[연계샘플] 모터 대체 검토품', specification='공급사 사양 검증 대기', unit='EA')
        add(db, MaterialSubstitute, **common, original_id=original.id, candidate_id=candidate.id,
            original_code=original.code, candidate_code=candidate.code, original_spec=original.specification,
            candidate_spec=candidate.specification, supplier='가상 대체 공급사',
            spec_comparison='[가상샘플] BOM의 구동 모터 대체 검토. 후보 치수·출력·장착 호환성 확인 대기.',
            evidence_document_version_id=versions[1].id, status='proposed')
        for kind in ('purchase_delays', 'fat_failures', 'equipment_stale'):
            add(db, NotificationRule, project_id=p.id, kind=kind, threshold=1, recipient_role='admin',
                channel='in_app', enabled=True, updated_by=ACTOR, updated_at=now)
        add(db, KpiTarget, definition_id=definition.id, project_id=p.id, target=20, valid_from=p.order_date,
            valid_to=None, owner='샘플 생산담당', updated_by=ACTOR)
        quote = db.scalar(select(Quote).where(Quote.project_id == p.id).order_by(Quote.id))
        if not db.scalar(select(Prediction.id).where(Prediction.quote_id == quote.id)):
            quotes.run_prediction(db, quote.id)
        db.flush()
        for kind, area in [('purchase_delays', 'purchase'), ('fat_failures', 'fat'), ('process_progress', 'process'), ('quality_summary', 'quality')]:
            agents.ask(db, Ask(project_id=p.id, area=area, query_type=kind, include_synthetic=True,
                question=f'[연계샘플] {code} {kind} 현황과 근거를 확인해줘'))
        agents.decide(db, Review(project_id=p.id, problem_type='quality', include_synthetic=True,
            issue='[연계샘플] 토크 검사 부적합 조치 검토', selected_option='공구 보정 후 재검사',
            options=[dict(label='공구 보정 후 재검사', delivery_impact='검사 공수 추가', quality_impact='기준값 재확인'),
                     dict(label='공구 교체 후 재검사', delivery_impact='공구 수급 확인', quality_impact='교정 성적 확인')],
            rationale='[가상 검토] 연결된 실패 시험을 근거로 보정과 재시험 절차를 검토합니다.',
            evidence_ids=[dict(kind='fat_result', id=fat.id)]))
        add(db, OperationAudit, project_id=p.id, actor=ACTOR, action=BATCH, entity_id=p.id,
            details={'synthetic': True, 'batch': BATCH})
        created.append(code)
    # Limit materialization to this batch even when unrelated live rules exist.
    for rule in db.scalars(select(NotificationRule).where(NotificationRule.project_id.in_([p.id for p in projects]), NotificationRule.is_synthetic.is_(True), NotificationRule.enabled.is_(True))):
        source = agent_recommendations.candidates(rule.kind, now, setting_values(db)['equipment_stale_minutes'], True).subquery()
        sources = list(db.execute(select(source).where(source.c.project_id == rule.project_id)).mappings())
        if len(sources) < rule.threshold:
            continue
        for row in sources:
            key = f'{rule.id}:{rule.recipient_role}:{rule.kind}:{rule.project_id}:{row["id"]}'
            if not db.scalar(select(Recommendation.id).where(Recommendation.occurrence_key == key)):
                add(db, Recommendation, project_id=rule.project_id, rule_id=rule.id, kind=rule.kind,
                    recipient_role=rule.recipient_role, entity_kind=agent_recommendations.KINDS[rule.kind][0],
                    entity_id=row['id'], occurrence_key=key, threshold=rule.threshold, recorded_by='알림 규칙', status='open')
    db.flush()
    report = validate(db, projects)
    return {'created': created, **report}


def validate(db, projects):
    ids = [p.id for p in projects]
    for p in projects:
        for cls in (WorkPlan, WorkCondition, EquipmentObservation, AlarmEvent, FatPrecheck, MaterialSubstitute, NotificationRule, KpiTarget):
            rows = list(db.scalars(select(cls).where(cls.project_id == p.id)))
            assert rows and all(r.is_synthetic for r in rows), (p.project_code, cls.__name__)
    # Validate cross-project provenance and inventory balances, not just FK existence.
    for sql in [
        'select count(*) from process_result r join work_plan p on p.id=r.plan_id where r.project_id=ANY(:ids) and r.project_id<>p.project_id',
        'select count(*) from material_usage u join goods_receipt g on g.id=u.receipt_id join purchase_order p on p.id=g.purchase_id join process_result r on r.id=u.result_id where u.project_id=ANY(:ids) and (u.project_id<>p.project_id or u.project_id<>r.project_id)',
        'select count(*) from goods_receipt g join purchase_order p on p.id=g.purchase_id where p.project_id=ANY(:ids) and g.quantity < (select coalesce(sum(u.quantity),0) from material_usage u where u.receipt_id=g.id)',
        'select count(*) from purchase_order p where p.project_id=ANY(:ids) and p.quantity < (select coalesce(sum(g.quantity),0) from goods_receipt g where g.purchase_id=p.id)',
        'select count(*) from quote q where q.project_id=ANY(:ids) and q.total_amount<>(q.snapshot->\'totals\'->>\'total_amount\')::bigint',
    ]:
        assert db.scalar(text(sql), {'ids': ids}) == 0, sql
    counts = {}
    for name, table in sorted(Base.metadata.tables.items()):
        q = select(func.count()).select_from(table)
        if 'project_id' in table.c:
            q = q.where(table.c.project_id.in_(ids))
        if name == 'project':
            q = q.where(table.c.id.in_(ids))
        elif name == 'goods_receipt':
            q = q.where(table.c.purchase_id.in_(select(PurchaseOrder.id).where(PurchaseOrder.project_id.in_(ids))))
        elif name in ('quote_line', 'prediction'):
            q = q.where(table.c.quote_id.in_(select(Quote.id).where(Quote.project_id.in_(ids))))
        counts[name] = db.scalar(q)
    return {'projects': len(ids), 'tables_checked': len(counts), 'counts': counts}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--allow-production', action='store_true')
    args = parser.parse_args()
    engine = make_engine()
    if engine.url.host not in ('localhost', '127.0.0.1', None) and not args.allow_production:
        raise RuntimeError('Production requires --allow-production and a verified backup.')
    with Session(engine) as db:
        try:
            result = seed(db)
            if args.apply:
                db.commit()
            else:
                db.rollback()
            print(json.dumps({'applied': args.apply, **result}, ensure_ascii=False, indent=2))
        except Exception:
            db.rollback()
            raise

if __name__ == '__main__':
    main()
