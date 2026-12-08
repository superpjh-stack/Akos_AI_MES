"""Evidence-backed manufacturing dashboards, as read from one scoped MVCC snapshot."""
from datetime import datetime, timedelta
from urllib.parse import urlencode

from sqlalchemy import text

from app.api.workspace.contracts import Metric
from app.api.workspace.policy import READ_ROLES, require_project
from app.services.workspace import fat_analysis, process_queries
from app.services.workspace.settings import setting_values
from app.services.workspace.master import SEOUL
from app.services.workspace.metric_queries import (
    EQUIPMENT, QUALITY, QUALITY_CHAINS, SCOPE, WORK, completion_cutoff, ordered_rows, paged, population, synthetic_count,
)


def percentage(numerator: float, denominator: float) -> float | None:
    return None if denominator <= 0 else round(numerator / denominator * 100, 2)


def metric(key, label, value, unit, formula, **parts):
    return Metric(key=key, label=label, value=value, unit=unit, formula=formula, **parts)


def _read(db, filters, ctes, columns, **extra):
    if filters.project_id is not None:
        require_project(db, filters.project_id)
    now = datetime.now(SEOUL)
    cutoff = completion_cutoff(now, filters.end)
    params = dict(project_id=filters.project_id, allowed=db.info['allowed_projects'],
                  start=filters.start, end=filters.end, cutoff=cutoff.date(), cutoff_at=cutoff,
                  process_code=getattr(filters, 'process_code', None), synthetic=filters.include_synthetic,
                  as_of=now, page_size=filters.page_size,
                  offset=(filters.page - 1) * filters.page_size) | extra
    row = db.execute(text(f'WITH RECURSIVE {SCOPE}{ctes} SELECT {columns}'), params).mappings().one()
    return now, row


def _page(items, total, filters, page=None):
    return dict(items=items, total=total, page=page or filters.page, page_size=filters.page_size)


def evidence(row, kind, label, path, **query):
    if row['is_synthetic']:
        label += ' · 가상'
        query['include_synthetic'] = 'true'
    return dict(id=row['id'], project_id=row['project_id'], kind=kind, label=label,
                href=path + ('?' + urlencode(query) if query else ''))


def _report(now, filters, row, metrics, series, sources, missing=None, **extra):
    return dict(as_of=now, filters=filters, metrics=metrics, series=series, evidence=sources,
                evidence_total=row['total'], rows=_page(row['items'], row['total'], filters),
                missing_counts=missing or {}, synthetic_count=row['synthetic_count'], **extra)


def _snapshot_sources(table, kind, synthetic='is_synthetic'):
    # Identifiers are constants supplied by the report implementation.
    return (f", (SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',{kind},"
            f"'is_synthetic',{synthetic}) ORDER BY id DESC), '[]'::jsonb) FROM {table}) source_ids")


def production(db, filters, *, collect_sources=False):
    sources_column = _snapshot_sources('work_evidence', "CASE WHEN kind='plan' THEN 'work_plan' ELSE 'process_result' END") if collect_sources else ''
    now, row = _read(db, filters, WORK, f"""
        {paged('work_evidence','day DESC, kind, id DESC')}, {synthetic_count('work_evidence')} synthetic_count,
        {ordered_rows('work_groups','project_id, process_code, unit')} groups,
        (SELECT sum(hours) FROM results) hours,
        (SELECT count(*) FILTER (WHERE delayed) FROM plans HAVING count(*)>0) delayed {sources_column}
    """)
    groups = row['groups']
    metrics = [
        metric('actual_hours', '실적 공수', row['hours'], 'h', '기간 내 시작해 집계 기준 시각까지 끝난 작업의 기록 공수 합계'),
        metric('delayed_plans', '기한 경과 미완료 계획', row['delayed'], '건', '기준일 전에 기한이 지났고 연결 완료량이 계획량보다 작은 승인 계획'),
    ]
    sources = []
    for r in row['items']:
        plan = r['kind'] == 'plan'
        sources.append(evidence(r, 'work_plan' if plan else 'process_result',
            f"{r['process_code']} · {'계획' if plan else '실적'} #{r['id']}", '/process/results',
            project_id=r['project_id'], record_id=r['id'], tab='plans' if plan else 'results'))
    series = {'actual_hours': [dict(label=f"#{g['project_id']} {g['process_code']} ({g['unit']})",
                                    value=g['actual_hours']) for g in groups]}
    return _report(now, filters, row, metrics, series, sources,
                   {'progress_percent': sum(g['progress_percent'] is None for g in groups)}, groups=groups,
                   **({'source_ids': row['source_ids']} if collect_sources else {}))


def quality(db, filters, *, item_code=None, kpi=False, collect_sources=False):
    cohort = QUALITY_CHAINS + """, outcomes AS (SELECT * FROM chain_outcomes
        WHERE CAST(:item_code AS text) IS NULL OR item_code=:item_code)"""
    extra_columns = _snapshot_sources('chain', "'fat_result'", 'synthetic') if collect_sources else ''
    if kpi:
        # Project entry dates are not claim incident dates. Select the order-date cohort.
        cohort += """, claims AS (SELECT p.id,p.id project_id,p.project_code,p.customer_claims,p.order_date,p.is_synthetic
          FROM projects p CROSS JOIN cfg c WHERE p.customer_claims IS NOT NULL AND CAST(:item_code AS text) IS NULL
          AND (c.first_day IS NULL OR p.order_date>=c.first_day)
          AND (c.last_day IS NULL OR p.order_date<=c.last_day))"""
        extra_columns = f""", (SELECT row_to_json(summary) FROM (
            SELECT {paged('claims','order_date DESC NULLS LAST,id DESC')}, {synthetic_count('claims')} synthetic_count,
            (SELECT sum(customer_claims) FROM claims) claims) summary) claim_summary"""
    now, row = _read(db, filters, cohort + """
        , trends AS (SELECT first_day, count(*) n, count(*) FILTER (WHERE first_result='PASS') first_pass,
            count(*) FILTER (WHERE final_result='PASS') final_pass,
            count(*) FILTER (WHERE final_result='FAIL') final_fail FROM outcomes GROUP BY first_day),
          failures AS (SELECT item_code label,count(*) value FROM outcomes WHERE final_result='FAIL' GROUP BY item_code)
    """, f"""
        {paged('outcomes','first_day DESC, root_id DESC')}, {synthetic_count('outcomes')} synthetic_count,
        (SELECT count(*) FROM outcomes WHERE first_result='PASS') first_pass,
        (SELECT count(*) FROM outcomes WHERE final_result='PASS') final_pass,
        {ordered_rows('trends','first_day')} trends, {ordered_rows('failures','value DESC, label')} failures
    """ + extra_columns, item_code=item_code)
    metrics, series = [], {'final_failures': row['failures']}
    for key, label in [('first_pass', '초회 합격률'), ('final_pass', '최종 합격률')]:
        key_rate = key + '_rate'
        metrics.append(metric(key_rate, label, percentage(row[key], row['total']), '%',
                              f"{label[:2]} PASS 체인 ÷ 기간 내 최초 시험 체인 × 100",
                              numerator=row[key], denominator=row['total']))
        series[key_rate] = [dict(label=t['first_day'], value=percentage(t[key], t['n'])) for t in row['trends']]
    if kpi:
        failed = sum(item['value'] for item in row['failures'])
        metrics.append(metric('final_failure_rate', 'FAT 최종 불합격률', percentage(failed, row['total']), '%',
                              '최종 FAIL 체인 ÷ 기간 내 최초 시험 체인 × 100', numerator=failed, denominator=row['total']))
        series['final_failure_rate'] = [dict(label=t['first_day'], value=percentage(t['final_fail'], t['n']))
                                        for t in row['trends']]
    sources = [evidence(r, 'fat_result', f"{r['item_code']} · 최종 시험 #{r['id']}", '/fat/results',
                        project_id=r['project_id'], record_id=r['id']) for r in row['items']]
    report = _report(now, filters, row, metrics, series, sources)
    if collect_sources:
        report['source_ids'] = row['source_ids']
    if kpi:
        report['claim_summary'] = row['claim_summary']
    return report


def equipment(db, filters):
    stale_minutes = setting_values(db)['equipment_stale_minutes']
    now, row = _read(db, filters, EQUIPMENT + """
        , distribution AS (SELECT current_state label,count(*) value FROM states GROUP BY current_state)
    """, f"""
        {paged('history','observed_at DESC, id DESC')}, {synthetic_count('history')} synthetic_count,
        {population('states')} equipment_total, {synthetic_count('states')} synthetic_equipment,
        {ordered_rows('states','equipment_code',offset='equipment_offset')} equipment,
        {ordered_rows('distribution','label')} distribution,
        (SELECT count(*) FROM states WHERE observed_at IS NULL) never_observed
    """, equipment_code=filters.equipment_code, state=filters.state,
       stale_after=timedelta(minutes=stale_minutes), equipment_offset=(filters.equipment_page - 1) * filters.page_size)
    sources = [evidence(r, 'equipment_observation', f"{r['equipment_code']} · 관측 #{r['id']}", '/process/monitoring',
                        project_id=r['project_id'], equipment_code=r['equipment_code'], record_id=r['id'], view='history')
               for r in row['items']]
    metrics = [metric('equipment_count', '조회 범위 설비', row['equipment_total'], '대', '등록 또는 업무에서 확인된 고유 설비 코드 수'),
               metric('observations', '기간 내 관측', row['total'], '건', '기간 내 수동 관측 기록 수')]
    return _report(now, filters, row, metrics, {'current_states': row['distribution']}, sources,
                   {'never_observed': row['never_observed']}, synthetic_equipment=row['synthetic_equipment'],
                   stale_minutes=stale_minutes,
                   equipment=_page(row['equipment'], row['equipment_total'], filters, filters.equipment_page))


def projects(db, filters, *, workbench=False):
    order = "CASE risk WHEN 'overdue' THEN 0 WHEN 'unknown' THEN 1 ELSE 2 END, due_on ASC NULLS LAST, project_code, id" if workbench else 'due_on ASC NULLS LAST, project_code, id'
    status_clause = '' if workbench else 'AND (CAST(:status AS text) IS NULL OR p.status=:status)'
    overview_status = 'AND (CAST(:status AS text) IS NULL OR status=:status)' if workbench else ''
    summary_columns = """, (SELECT jsonb_build_object('active', count(*) FILTER (WHERE status='active'),
        'done',count(*) FILTER (WHERE status='done'), 'overdue',count(*) FILTER (WHERE risk='overdue'),
        'unknown',count(*) FILTER (WHERE risk='unknown')) FROM project_details) summary""" if workbench else ''
    costs = db.info['principal'].role in READ_ROLES['quotes']
    cost_fields = ', b.total_cost budget_cost, s.actual_cost' if costs else ''
    budget_join = 'LEFT JOIN budget b ON b.project_id=p.id AND (c.synthetic OR NOT b.is_synthetic)' if costs else ''
    budget_synthetic = ' OR coalesce(b.is_synthetic,false)' if costs else ''
    now, row = _read(db, filters, WORK + QUALITY + f"""
        , progress AS (
          SELECT project_id,jsonb_agg(to_jsonb(g) ORDER BY process_code,unit) progress,
                 bool_or(synthetic_count>0) synthetic FROM work_groups g GROUP BY project_id
        ), rates AS (
          SELECT project_id,count(*) chains,count(*) FILTER (WHERE final_result='PASS') passed,
                 bool_or(is_synthetic) synthetic FROM outcomes GROUP BY project_id
        ), project_details AS (
          SELECT p.id,p.id project_id,p.project_code,p.name,p.status,p.customer,
                 p.is_synthetic OR coalesce(g.synthetic,false) OR coalesce(q.synthetic,false)
                 OR coalesce(s.is_synthetic,false){budget_synthetic} is_synthetic,
                 p.order_date+p.requested_days due_on,s.delivered_date,
                 CASE WHEN p.order_date+p.requested_days IS NULL OR (p.status='done' AND s.delivered_date IS NULL)
                      THEN 'unknown'
                      WHEN coalesce(s.delivered_date,c.cutoff)>p.order_date+p.requested_days THEN 'overdue'
                      ELSE 'on_time' END risk,
                 coalesce(g.progress,'[]'::jsonb) progress,coalesce(q.chains,0) chains,
                 round(100.0*q.passed/nullif(q.chains,0),2) final_pass_rate {cost_fields}
          FROM projects p CROSS JOIN cfg c LEFT JOIN progress g ON g.project_id=p.id
          LEFT JOIN rates q ON q.project_id=p.id LEFT JOIN settlement s ON s.project_id=p.id
             AND (c.synthetic OR NOT s.is_synthetic) AND s.delivered_date<=c.cutoff
          {budget_join}
          WHERE (CAST(:customer AS text) IS NULL OR p.customer=:customer)
            {status_clause}
        ), overview AS (SELECT * FROM project_details WHERE (CAST(:risk AS text) IS NULL OR risk=:risk) {overview_status}),
        by_status AS (SELECT status label,count(*) value FROM overview GROUP BY status)
    """, f"""
        {paged('overview',order)}, {synthetic_count('overview')} synthetic_count,
        {ordered_rows('by_status','label')} distribution {summary_columns}
    """, customer=filters.customer, status=filters.status, risk=filters.risk)
    if workbench:
        for project in row['items']:
            for group in project['progress']:
                if group['planned'] and group['progress_percent'] is None:
                    group['progress_percent'] = 0
    sources = [evidence(r, 'project', r['project_code'], f"/projects/{r['id']}") for r in row['items']]
    return _report(now, filters, row, [metric('projects', '조회 대상 프로젝트', row['total'], '건', '접근 범위 내 프로젝트 수')],
                   {'project_status': row['distribution']}, sources,
                   **(dict(summary=row['summary'], cutoff=completion_cutoff(now, filters.end).date()) if workbench else {}))


def failures(db, filters, *, collect_sources=False):
    result = fat_analysis.failure_analysis(db, filters, collect_sources=collect_sources)
    history = result['history']
    sources = [evidence(r, 'fat_result', f"{r['item_code']} · FAIL #{r['id']}", '/fat/results',
                        project_id=r['project_id'], record_id=r['id']) for r in history['items']]
    count, tests = result['failure_count'], result['test_count']
    return result | dict(as_of=datetime.now(SEOUL), filters=filters, rows=history, evidence=sources,
        evidence_total=history['total'], missing_counts={}, metrics=[
            metric('failure_rate', '시험 실패율', percentage(count, tests), '%',
                           'FAIL 시험 건수 ÷ 전체 시험 건수 × 100', numerator=count, denominator=tests)],
        series={'failures': [dict(label=g['item'], value=g['count']) for g in result['groups']]})


def process(db, filters):
    result = process_queries.analysis(db, filters)
    return result.model_dump() | {'rows': dict(items=result.evidence, total=result.evidence_total,
                                               page=filters.page, page_size=filters.page_size)}
