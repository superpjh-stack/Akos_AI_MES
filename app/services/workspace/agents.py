"""Structured queries and deliberate decisions. All sources belong to one selected project."""
from datetime import UTC, datetime

from fastapi.encoders import jsonable_encoder

from app.api.workspace.agent_contracts import AREAS, Ask, Source
from app.api.workspace.analytics_contracts import ReportFilters
from app.api.workspace.fat_contracts import FatFilters
from app.api.workspace.policy import READ_ROLES, actor, require_area, require_project
from app.api.workspace.procurement_contracts import ProcurementFilters
from app.db.workspace_models import Decision, Question
from app.services import auth, operations
from app.services.workspace import agent_evidence as ev, metrics
from app.services.workspace.settings import setting_values
from app.services.workspace.process_queries import _dates, _page
from app.services.workspace.procurement_queries import order_rows

POLICY = {'all': 'questions', 'purchase': 'purchase', 'fat': 'fat', 'process': 'process', 'quality': 'fat'}


def structured(db, body):
    common = dict(project_id=body.project_id, start=body.start, end=body.end,
                  include_synthetic=body.include_synthetic, page_size=100)
    kind = body.query_type
    if kind == 'purchase_delays':
        rows = order_rows(db, ProcurementFilters(**common, risk='납기 초과'), risks=True, collect_sources=True)
        result = dict(as_of=datetime.now(UTC), evidence=[], source_ids=rows['source_ids'] or [],
                      metrics=[metrics.metric('overdue', '납기 초과 미입고 발주', rows['total'], '건',
                                              '필요일이 지난 활성 발주 중 미입고 잔량이 있는 행 수')])
    elif kind == 'fat_failures':
        result = metrics.failures(db, FatFilters(**common), collect_sources=True)
    elif kind == 'process_progress':
        result = metrics.production(db, ReportFilters(**common), collect_sources=True)
    else:
        result = metrics.quality(db, ReportFilters(**common), collect_sources=True)
    preview = {(e['kind'], e['id']): e for e in result['evidence']}
    links = []
    for ref in result['source_ids']:
        source_kind = ref.get('kind') or ('purchase_order' if kind == 'purchase_delays' else 'fat_result')
        label = preview.get((source_kind, ref['id']), {}).get('label')
        # A real order's displayed balance can include an opted-in synthetic receipt.
        links.append(ev.source_link(source_kind, ref['id'], body.project_id, ref['is_synthetic'], label,
                                    include_synthetic=source_kind == 'purchase_order' and body.include_synthetic))
    answer = dict(metrics=result['metrics'], evidence_total=len(links),
                  synthetic_count=sum(e['is_synthetic'] for e in links))
    if kind == 'purchase_delays':
        answer['balance_sources_complete'] = True
    answer['groups'] = result.get('groups', [])
    answer['series'] = result.get('series', {})
    return result['as_of'], jsonable_encoder(answer), links


def ask(db, body):
    project = ev.project(db, body.project_id, body.include_synthetic)
    require_area(db, POLICY[body.area], False)
    if body.query_type:
        require_area(db, POLICY[AREAS[body.query_type]], False)
        as_of, answer, evidence = structured(db, body)
        parts = [f"{m['label']} {m['value']:g}{m['unit']}" if m['value'] is not None else f"{m['label']} 미수집"
                 for m in answer['metrics']]
        answer['answer'] = ' · '.join(parts)
    else:
        as_of, evidence = datetime.now(UTC), []
        answer = dict(answer='생성 모델 미연결. 지원 질문을 선택하면 업무 기록을 조회할 수 있습니다.',
                      metrics=[], groups=[], series={}, evidence_total=0, synthetic_count=0)
    row = Question(**body.model_dump(), mode='structured' if body.query_type else 'unconnected',
                   user_id=db.info['principal'].id, recorded_by=actor(db), answer=answer,
                   evidence_ids=evidence, as_of=as_of, is_synthetic=bool(project.is_synthetic or answer['synthetic_count']))
    db.add(row)
    db.flush()
    return question_data(db, row, body.include_synthetic, page_size=setting_values(db)['default_page_size'])


def question_data(db, row, include_synthetic, page=1, page_size=25):
    answer, evidence = row.answer, row.evidence_ids
    if row.query_type == 'purchase_delays' and not answer.get('balance_sources_complete'):
        # Earlier snapshots did not record the receipts used for the balance. Retain the question for requery.
        answer = dict(answer='과거 입고 근거가 불완전합니다. 현재 근거로 재질의하세요.', legacy_incomplete=True,
                      metrics=[], groups=[], series={}, synthetic_count=None, evidence_total=0)
        evidence = []
    visible = evidence[(page-1)*page_size:page*page_size]
    legacy = [entry for entry in visible if 'is_synthetic' not in entry]
    if legacy:
        project = ev.project(db, row.project_id, include_synthetic)
        refs = [Source(kind=e['kind'], id=e['id']) for e in legacy]
        labels = {(e['kind'], e['id']): e['label'] for e in legacy}
        resolved = ev.resolve(db, project, refs, include_synthetic, labels=labels)
        fresh = {(e['kind'], e['id']): e for e in resolved}
        visible = [fresh.get((e['kind'], e['id']), e) for e in visible]
    return {name: getattr(row, name) for name in (
        'id', 'user_id', 'recorded_by', 'project_id', 'area', 'question', 'query_type', 'mode',
        'start', 'end', 'include_synthetic', 'as_of', 'created_at', 'is_synthetic',
    )} | answer | dict(evidence=visible,
                           evidence_page=page, evidence_page_size=page_size)


def readable_questions(db, synthetic):
    principal = db.info['principal']
    areas = [area for area, policy in POLICY.items() if principal.role in READ_ROLES[policy]]
    types = [kind for kind, area in AREAS.items() if area in areas]
    q = ev.scoped(db, Question, synthetic).where(
        Question.area.in_(areas), Question.query_type.is_(None) | Question.query_type.in_(types),
        ev.valid_sources(db, Question, synthetic))
    if not synthetic:
        q = q.where(Question.query_type.is_distinct_from('purchase_delays') | ~Question.include_synthetic |
                    Question.answer.contains({'balance_sources_complete': True}))
    return q if principal.role == 'admin' else q.where(Question.user_id == principal.id)


def one_question(db, record_id, synthetic):
    row = db.scalar(readable_questions(db, synthetic).where(Question.id == record_id))
    if row is None:
        raise ev.missing()
    return row


def requery(db, record_id, synthetic):
    row = one_question(db, record_id, synthetic)
    values = {k: getattr(row, k) for k in Ask.model_fields}
    values['include_synthetic'] = synthetic and row.include_synthetic
    return ask(db, Ask(**values))


def list_records(db, model, query, filters, serialize):
    if filters.project_id is not None:
        require_project(db, filters.project_id)
        query = query.where(model.project_id == filters.project_id)
    query = query.where(*_dates(model.created_at, filters, timestamp=True))
    page = _page(db, query, filters, (model.created_at.desc(), model.id.desc()), records=True)
    return page | {'items': [serialize(r) for r in page['items']]}


def questions(db, filters):
    q = readable_questions(db, filters.include_synthetic)
    for key in ('area', 'mode', 'user_id'):
        value = getattr(filters, key)
        if value is not None:
            q = q.where(getattr(Question, key) == value)
    if filters.search:
        q = q.where(Question.question.icontains(filters.search, autoescape=True))
    return list_records(db, Question, q, filters, lambda row: question_data(
        db, row, filters.include_synthetic, page_size=filters.page_size))


def decision_data(db, row):
    options = row.options if auth.can_read_quotes(db) else [
        {k: v for k, v in option.items() if k != 'cost_impact'} for option in row.options]
    return {key: getattr(row, key) for key in (
        'id', 'project_id', 'issue', 'problem_type', 'selected_option', 'rationale', 'recorded_by', 'created_at',
        'version', 'is_synthetic')} | dict(options=options, evidence=row.evidence_ids)


def decide(db, body):
    project = ev.project(db, body.project_id, body.include_synthetic)
    evidence = ev.resolve(db, project, body.evidence_ids, body.include_synthetic)
    row = Decision(project_id=project.id, recorded_by=actor(db), issue=body.issue, problem_type=body.problem_type,
                   selected_option=body.selected_option, options=[o.model_dump(exclude_none=True) for o in body.options],
                   rationale=body.rationale, evidence_ids=evidence,
                   is_synthetic=project.is_synthetic or any('include_synthetic=true' in e['href'] for e in evidence))
    db.add(row)
    db.flush()
    operations.audit(db, project.id, row.recorded_by, 'agent.decision_recorded', row.id, {
        'version': row.version, 'evidence_count': len(evidence), 'is_synthetic': row.is_synthetic,
    })
    return decision_data(db, row)


def decisions(db, filters):
    q = ev.scoped(db, Decision, filters.include_synthetic).where(ev.valid_sources(db, Decision, filters.include_synthetic))
    if filters.problem_type:
        q = q.where(Decision.problem_type == filters.problem_type)
    if filters.search:
        q = q.where(Decision.issue.icontains(filters.search, autoescape=True))
    return list_records(db, Decision, q, filters, lambda row: decision_data(db, row))
