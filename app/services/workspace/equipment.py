"""Prioritized equipment cards, independent current-state totals and period history."""
from datetime import timedelta
from app.services.workspace.metrics import _read, _report, _page, evidence
from app.services.workspace.metric_queries import EQUIPMENT, paged, ordered_rows, population, synthetic_count
from app.services.workspace.settings import setting_values


def workbench(db, filters):
    stale_minutes = setting_values(db)['equipment_stale_minutes']
    now, row = _read(db, filters, EQUIPMENT + """
      , named_devices AS (
        SELECT s.*, coalesce(m.label,s.equipment_code) equipment_name,p.name project_name
        FROM states s LEFT JOIN projects p ON p.id=s.project_id
        LEFT JOIN master_code m ON m."group"='equipment' AND m.code=s.equipment_code AND m.active
          AND (:synthetic OR NOT m.is_synthetic)
      ), named_history AS (
        SELECT h.*,p.name project_name FROM history h JOIN projects p ON p.id=h.project_id
      )
    """, f"""
      {paged('named_history','observed_at DESC, id DESC')}, {synthetic_count('history')} synthetic_count,
      {population('states')} equipment_total, {synthetic_count('states')} synthetic_equipment,
      {ordered_rows('named_devices',"CASE current_state WHEN 'stopped' THEN 0 WHEN 'unknown' THEN 1 WHEN 'idle' THEN 2 ELSE 3 END, observed_at NULLS FIRST, equipment_code",offset='equipment_offset')} equipment,
      (SELECT jsonb_build_object(
        'running',count(*) FILTER (WHERE current_state='running'),
        'idle',count(*) FILTER (WHERE current_state='idle'),
        'stopped',count(*) FILTER (WHERE current_state='stopped'),
        'unknown',count(*) FILTER (WHERE current_state='unknown')) FROM device_states) summary,
      (SELECT count(*) FROM states WHERE observed_at IS NULL) never_observed
    """, equipment_code=filters.equipment_code, state=filters.state,
       stale_after=timedelta(minutes=stale_minutes), equipment_offset=(filters.equipment_page-1)*filters.page_size)
    return _report(now, filters, row, [], {},
        [evidence(r, 'equipment_observation', r['equipment_code'], '/process/monitoring',
                  project_id=r['project_id'], equipment_code=r['equipment_code'], record_id=r['id'], view='history') for r in row['items']],
        {'never_observed': row['never_observed']}, summary=row['summary'],
        synthetic_equipment=row['synthetic_equipment'], stale_minutes=stale_minutes,
        equipment=_page(row['equipment'],row['equipment_total'],filters,filters.equipment_page))
