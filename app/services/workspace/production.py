"""One scoped SQL snapshot for actionable plans, activity and progress."""
from app.services.workspace import metrics
from app.services.workspace.metric_queries import WORK, ordered_rows, paged


def workbench(db, filters):
    ctes = WORK + """
    , task_balances AS (
      SELECT w.id,w.project_id,p.project_code,p.name project_name,w.process_code,w.operator,
        w.equipment_code,w.part_code,w.due_on,w.planned_quantity,w.planned_hours,w.unit,
        coalesce(l.completed,0) completed,greatest(w.planned_quantity-coalesce(l.completed,0),0) remaining,
        w.is_synthetic OR p.is_synthetic OR coalesce(l.synthetic,false) is_synthetic,
        CASE WHEN coalesce(l.completed,0)>=w.planned_quantity THEN 'complete'
          WHEN w.due_on<c.cutoff THEN 'overdue' WHEN w.due_on=c.cutoff THEN 'due' ELSE 'upcoming' END status,
        greatest(c.cutoff-w.due_on,0) late_days
      FROM work_plan w JOIN projects p ON p.id=w.project_id CROSS JOIN cfg c
      LEFT JOIN completions l ON l.plan_id=w.id AND l.project_id=w.project_id
        AND l.process_code=w.process_code AND l.unit=w.unit
      WHERE w.approved AND w.cancelled_at IS NULL AND (c.synthetic OR NOT w.is_synthetic)
        AND (CAST(:process_code AS text) IS NULL OR w.process_code=:process_code)
    ), selected_tasks AS (
      SELECT * FROM task_balances WHERE :task_status='all'
        OR (:task_status='open' AND status<>'complete') OR status=:task_status
    ), activity AS (
      SELECT r.id,r.project_id,p.project_code,p.name project_name,r.plan_id,r.process_code,
        r.quantity,r.unit,r.hours,r.ended_at,r.lot,r.synthetic is_synthetic
      FROM results r JOIN projects p ON p.id=r.project_id
    ), linked_activity AS (
      SELECT r.id,r.project_id,p.project_code,p.name project_name,r.plan_id,r.process_code,
        r.quantity,r.unit,r.hours,r.ended_at,r.lot,r.synthetic is_synthetic
      FROM all_results r JOIN projects p ON p.id=r.project_id JOIN task_balances w ON w.id=r.plan_id
        AND w.project_id=r.project_id AND w.process_code=r.process_code AND w.unit=r.unit
      WHERE w.id=:task_id
    ), named_groups AS (
      SELECT g.project_id,g.process_code,g.unit,g.planned,g.completed,g.actual_hours,g.delayed_plans,
        g.synthetic_count,coalesce(g.progress_percent,CASE WHEN g.planned>0 THEN 0 END) progress_percent,
        p.project_code,p.name project_name FROM work_groups g JOIN projects p ON p.id=g.project_id
    ), process_choices AS (
      SELECT w.process_code FROM work_plan w JOIN projects p ON p.id=w.project_id CROSS JOIN cfg c
        WHERE w.cancelled_at IS NULL AND (c.synthetic OR NOT w.is_synthetic)
      UNION SELECT r.process_code FROM process_result r JOIN projects p ON p.id=r.project_id CROSS JOIN cfg c
        WHERE r.cancelled_at IS NULL AND (c.synthetic OR NOT r.is_synthetic)
    )
    """
    order = "CASE status WHEN 'overdue' THEN 0 WHEN 'due' THEN 1 WHEN 'upcoming' THEN 2 ELSE 3 END,due_on,id"
    now, row = metrics._read(db, filters, ctes, f"""
      {paged('selected_tasks', order)},
      {ordered_rows('activity','ended_at DESC,id DESC',offset='result_offset')} activity,
      {ordered_rows('named_groups','delayed_plans DESC,project_code,process_code,unit')} groups,
      (SELECT row_to_json(t) FROM task_balances t WHERE id=:task_id) selected_task,
      (SELECT coalesce(jsonb_agg(x),'[]'::jsonb) FROM
        (SELECT * FROM linked_activity ORDER BY ended_at DESC,id DESC LIMIT 5) x) linked_activity,
      (SELECT count(*) FROM linked_activity) linked_total,
      (SELECT coalesce(jsonb_agg(process_code ORDER BY process_code),'[]'::jsonb) FROM process_choices) choices,
      (SELECT count(*) FROM task_balances WHERE status='overdue') overdue,
      (SELECT count(*) FROM task_balances WHERE status='due') due,
      (SELECT count(*) FROM task_balances WHERE status<>'complete') open,
      (SELECT count(*) FROM activity) recorded_results,
      (SELECT sum(hours) FROM activity) actual_hours,
      (SELECT count(*) FROM work_plan w JOIN projects p ON p.id=w.project_id CROSS JOIN cfg c
        WHERE w.cancelled_at IS NULL AND (c.synthetic OR NOT w.is_synthetic)
        AND (CAST(:process_code AS text) IS NULL OR w.process_code=:process_code)) registered_plans,
      (SELECT count(*) FROM all_results) registered_results
    """, task_status=filters.task_status, task_id=filters.task_id,
      result_offset=(filters.result_page-1)*filters.page_size)
    from app.services.workspace.metric_queries import completion_cutoff
    return dict(as_of=now, cutoff=completion_cutoff(now, filters.end).date(), filters=filters,
                summary={k: row[k] for k in ('overdue','due','open','recorded_results','actual_hours',
                                              'registered_plans','registered_results')},
                tasks=metrics._page(row['items'],row['total'],filters),
                activity=metrics._page(row['activity'],row['recorded_results'],filters,filters.result_page),
                groups=row['groups'],process_choices=row['choices'],selected_task=row['selected_task'],
                linked_activity=row['linked_activity'],linked_total=row['linked_total'])
