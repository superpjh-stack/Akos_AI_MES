"""Scoped inspection queues and chronological evidence in one database snapshot."""
from app.services.workspace.metrics import _read, _report, metric, percentage, evidence
from app.services.workspace.metric_queries import QUALITY_CHAINS, paged, ordered_rows, synthetic_count, completion_cutoff


def workbench(db, filters):
    now, row = _read(db, filters, QUALITY_CHAINS + """
      , outcomes AS (SELECT * FROM chain_outcomes
          WHERE CAST(:item_code AS text) IS NULL OR item_code=:item_code),
      tasks AS (
        SELECT o.*, p.name project_name, p.project_code, f.issue, f.action,
          (SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', t.id, 'project_id', t.project_id, 'project_code', p.project_code,
            'item_code', t.item_code, 'standard', t.standard, 'product_code', t.product_code,
            'tested_on', t.tested_on, 'result', t.result, 'issue', t.issue, 'action', t.action,
            'recorded_by', t.recorded_by, 'previous_id', t.previous_id, 'retest_count', h.retests,
            'is_latest', NOT EXISTS (SELECT 1 FROM fat_result n WHERE n.previous_id=t.id),
            'is_synthetic', h.synthetic) ORDER BY h.retests), '[]'::jsonb)
           FROM chain h JOIN eligible_trials t ON t.id=h.id WHERE h.root_id=o.root_id) history
        FROM outcomes o JOIN projects p ON p.id=o.project_id JOIN eligible_trials f ON f.id=o.id
        WHERE :result='all' OR o.final_result=:result
      ), trends AS (
        SELECT first_day label, count(*) total,
          count(*) FILTER (WHERE first_result='PASS') first_pass,
          count(*) FILTER (WHERE final_result='PASS') final_pass FROM outcomes GROUP BY first_day
      ), failures AS (
        SELECT item_code label, count(*) value FROM outcomes WHERE final_result='FAIL' GROUP BY item_code
      )
    """, f"""
      {paged('tasks',"CASE WHEN final_result='FAIL' THEN 0 ELSE 1 END, tested_on, root_id")},
      {synthetic_count('outcomes')} synthetic_count,
      (SELECT count(*) FROM outcomes) cohort_total,
      (SELECT count(*) FROM outcomes WHERE first_result='PASS') first_pass,
      (SELECT count(*) FROM outcomes WHERE final_result='PASS') final_pass,
      (SELECT count(*) FROM outcomes WHERE final_result='FAIL') failed,
      {ordered_rows('trends','label')} trends, {ordered_rows('failures','value DESC, label')} failures
    """, item_code=filters.item_code, result=filters.result)
    metrics, series = [], {'final_failures': row['failures']}
    for key, title in [('first_pass', '초회 합격률'), ('final_pass', '최종 합격률')]:
        metrics.append(metric(key+'_rate', title, percentage(row[key], row['cohort_total']), '%',
                              'PASS 시험 체인 ÷ 기간 내 최초 시험 체인 × 100',
                              numerator=row[key], denominator=row['cohort_total']))
        series[key+'_rate'] = [dict(label=t['label'], value=percentage(t[key], t['total'])) for t in row['trends']]
    return _report(now, filters, row, metrics, series,
        [evidence(r, 'fat_result', r['item_code'], '/fat/results', project_id=r['project_id'], record_id=r['id']) for r in row['items']],
        summary=dict(total=row['cohort_total'], failed=row['failed'], passed=row['final_pass']),
        cutoff=completion_cutoff(now, filters.end).date())
