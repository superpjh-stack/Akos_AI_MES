"""PostgreSQL report populations. Each report executes its CTEs in one statement."""

from datetime import date, datetime, time

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import aggregate_order_by


def completion_cutoff(as_of: datetime, end: date | None) -> datetime:
    """The earlier of the observed Seoul instant and the inclusive reporting day's end."""
    if end is None or end >= as_of.date():
        return as_of
    return datetime.combine(end, time.max, tzinfo=as_of.tzinfo)


def ordered_json_query(rows, *order):
    records = aggregate_order_by(rows.table_valued(), *order)
    return select(func.jsonb_agg(records)).select_from(rows).scalar_subquery()


# Parameters appear once with explicit SQL types, including when the filter is absent.
SCOPE = """
cfg AS (
 SELECT CAST(:project_id AS integer) selected, CAST(:allowed AS integer[]) allowed,
        CAST(:start AS date) first_day, CAST(:end AS date) last_day,
        CAST(:as_of AS timestamptz) as_of, CAST(:cutoff AS date) cutoff,
        CAST(:cutoff_at AS timestamptz) cutoff_at, CAST(:synthetic AS boolean) synthetic
), projects AS (
 SELECT p.* FROM project p CROSS JOIN cfg c
 WHERE (c.allowed IS NULL OR p.id = ANY(c.allowed)) AND (c.selected IS NULL OR p.id=c.selected)
 AND (c.synthetic OR NOT p.is_synthetic)
)"""

WORK = """
, all_results AS (
 SELECT r.*, p.is_synthetic OR r.is_synthetic synthetic,
        (r.started_at AT TIME ZONE 'Asia/Seoul')::date work_day
 FROM process_result r JOIN projects p ON p.id=r.project_id CROSS JOIN cfg c
 WHERE (CAST(:process_code AS text) IS NULL OR r.process_code=:process_code)
 AND r.cancelled_at IS NULL AND r.ended_at <= c.cutoff_at AND (c.synthetic OR NOT r.is_synthetic)
), results AS (
 SELECT r.* FROM all_results r CROSS JOIN cfg c
 WHERE (c.first_day IS NULL OR r.work_day >= c.first_day) AND (c.last_day IS NULL OR r.work_day <= c.last_day)
), completions AS (
 SELECT r.plan_id,r.project_id,r.unit,r.process_code,sum(r.quantity) completed,bool_or(r.synthetic) synthetic
 FROM all_results r WHERE r.plan_id IS NOT NULL
 GROUP BY r.plan_id,r.project_id,r.unit,r.process_code
), plans AS (
 SELECT w.*, p.is_synthetic OR w.is_synthetic OR coalesce(l.synthetic,false) synthetic,
        l.completed linked_completed,
        w.due_on < c.cutoff AND coalesce(l.completed,0)<w.planned_quantity delayed
 FROM work_plan w JOIN projects p ON p.id=w.project_id CROSS JOIN cfg c
 LEFT JOIN completions l ON l.plan_id=w.id AND l.project_id=w.project_id AND l.unit=w.unit AND l.process_code=w.process_code
 WHERE (CAST(:process_code AS text) IS NULL OR w.process_code=:process_code)
 AND w.approved AND w.cancelled_at IS NULL AND (c.synthetic OR NOT w.is_synthetic)
 AND (c.first_day IS NULL OR w.due_on >= c.first_day) AND (c.last_day IS NULL OR w.due_on <= c.last_day)
), work AS (
 SELECT id, project_id, process_code, unit, synthetic is_synthetic, 'plan' kind, due_on AS day,
        planned_quantity planned, NULL::numeric completed, linked_completed, NULL::numeric actual_hours,
        delayed FROM plans
 UNION ALL
 SELECT id, project_id, process_code, unit, synthetic, 'result', work_day, NULL, quantity, NULL, hours, NULL FROM results
), work_evidence AS (
 SELECT * FROM work
 UNION ALL
 SELECT r.id,r.project_id,r.process_code,r.unit,r.synthetic,'prior_result',r.work_day,NULL,r.quantity,NULL,r.hours,NULL
 FROM all_results r JOIN plans w ON w.id=r.plan_id AND w.project_id=r.project_id
 AND w.unit=r.unit AND w.process_code=r.process_code CROSS JOIN cfg c
 WHERE r.work_day<c.first_day
), work_groups AS (
 SELECT project_id, process_code, unit, sum(planned) planned, sum(completed) completed, sum(actual_hours) actual_hours,
        round(100*sum(linked_completed)/nullif(sum(planned),0),2) progress_percent,
        count(*) FILTER (WHERE delayed) delayed_plans, count(*) FILTER (WHERE is_synthetic) synthetic_count
 FROM work GROUP BY project_id, process_code, unit
)"""

# Anchor the cohort on original tests. Descendants can contribute only up to the report cutoff.
QUALITY_CHAINS = """
, eligible_trials AS (
 SELECT f.*, f.is_synthetic OR p.is_synthetic synthetic FROM fat_result f
 JOIN projects p ON p.id=f.project_id CROSS JOIN cfg c
 WHERE (c.synthetic OR NOT f.is_synthetic) AND f.tested_on <= c.cutoff
), chain AS (
 SELECT f.id root_id, f.id, f.project_id, f.tested_on first_day, f.tested_on, f.item_code,
        f.result first_result, f.result, f.synthetic, 0 retests
 FROM eligible_trials f CROSS JOIN cfg c WHERE f.previous_id IS NULL
 AND (c.first_day IS NULL OR f.tested_on >= c.first_day)
 UNION ALL
 SELECT h.root_id, t.id, h.project_id, h.first_day, t.tested_on, h.item_code, h.first_result,
        t.result, h.synthetic OR t.synthetic, h.retests+1
 FROM chain h JOIN eligible_trials t ON t.previous_id=h.id AND t.project_id=h.project_id
), chain_outcomes AS (
 SELECT DISTINCT ON (root_id) root_id, id, project_id, first_day, tested_on, item_code, first_result,
        result final_result, retests, synthetic is_synthetic FROM chain ORDER BY root_id,retests DESC
)"""

QUALITY = QUALITY_CHAINS + ", outcomes AS (SELECT * FROM chain_outcomes)"

EQUIPMENT = """
, observations AS (
 SELECT e.id,e.project_id,e.equipment_code,e.process_code,e.state,e.observed_at,e.source,e.work_hours,e.recorded_by,
        p.is_synthetic OR e.is_synthetic is_synthetic
 FROM equipment_observation e JOIN projects p ON p.id=e.project_id CROSS JOIN cfg c
 WHERE (CAST(:process_code AS text) IS NULL OR e.process_code=:process_code)
 AND (CAST(:equipment_code AS text) IS NULL OR e.equipment_code=:equipment_code)
 AND (c.synthetic OR NOT e.is_synthetic) AND e.observed_at<=c.as_of
), period_observations AS (
 SELECT o.* FROM observations o CROSS JOIN cfg c
 WHERE (c.first_day IS NULL OR (o.observed_at AT TIME ZONE 'Asia/Seoul')::date>=c.first_day)
 AND (c.last_day IS NULL OR (o.observed_at AT TIME ZONE 'Asia/Seoul')::date<=c.last_day)
), latest AS (
 SELECT DISTINCT ON (equipment_code) * FROM observations ORDER BY equipment_code,observed_at DESC,id DESC
), inventory AS (
 SELECT equipment_code,project_id,is_synthetic FROM observations
 UNION ALL
 SELECT w.equipment_code,w.project_id,w.is_synthetic OR p.is_synthetic FROM work_plan w
 JOIN projects p ON p.id=w.project_id CROSS JOIN cfg c
 WHERE (CAST(:process_code AS text) IS NULL OR w.process_code=:process_code)
 AND w.equipment_code IS NOT NULL AND w.cancelled_at IS NULL AND (c.synthetic OR NOT w.is_synthetic)
 UNION ALL
 SELECT r.equipment_code,r.project_id,r.is_synthetic OR p.is_synthetic FROM process_result r
 JOIN projects p ON p.id=r.project_id CROSS JOIN cfg c
 WHERE (CAST(:process_code AS text) IS NULL OR r.process_code=:process_code)
 AND r.equipment_code IS NOT NULL AND r.cancelled_at IS NULL AND (c.synthetic OR NOT r.is_synthetic)
 UNION ALL
 SELECT a.equipment_code,a.project_id,a.is_synthetic OR p.is_synthetic FROM alarm_event a
 JOIN projects p ON p.id=a.project_id CROSS JOIN cfg c
 WHERE CAST(:process_code AS text) IS NULL AND a.occurred_at<=c.as_of AND (c.synthetic OR NOT a.is_synthetic)
 UNION ALL
 SELECT m.code,NULL,m.is_synthetic FROM master_code m CROSS JOIN cfg c
 WHERE CAST(:process_code AS text) IS NULL AND m."group"='equipment' AND m.active AND c.selected IS NULL AND (c.synthetic OR NOT m.is_synthetic)
), devices AS (
 SELECT equipment_code, CASE WHEN count(DISTINCT project_id)=1 THEN min(project_id) END project_id,
        count(DISTINCT project_id) project_count,bool_and(is_synthetic) synthetic_only FROM inventory
 WHERE CAST(:equipment_code AS text) IS NULL OR equipment_code=:equipment_code GROUP BY equipment_code
), device_states AS (
 SELECT d.equipment_code,d.project_count,coalesce(l.project_id,d.project_id) project_id,l.observed_at,l.id,l.state,l.source,
        coalesce(l.is_synthetic,d.synthetic_only) is_synthetic,
        CASE WHEN l.id IS NULL OR l.observed_at<c.as_of-CAST(:stale_after AS interval) THEN 'unknown' ELSE l.state END current_state,
        l.observed_at<c.as_of-CAST(:stale_after AS interval) stale
 FROM devices d CROSS JOIN cfg c LEFT JOIN latest l USING(equipment_code)
), states AS (
 SELECT * FROM device_states WHERE CAST(:state AS text) IS NULL OR current_state=:state
), history AS (
 SELECT h.* FROM period_observations h JOIN states s USING(equipment_code)
)"""


def ordered_rows(source, order, *, offset=None):
    """All identifiers are internal constants. Only offsets and limits are bound user values."""
    limit = f' LIMIT :page_size OFFSET :{offset}' if offset else ''
    return (f"(SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY {order}), '[]'::jsonb) "
            f"FROM (SELECT * FROM {source} ORDER BY {order}{limit}) s)")


def population(source):
    return f'(SELECT count(*) FROM {source})'


def synthetic_count(source):
    return f'(SELECT count(*) FROM {source} WHERE is_synthetic)'


def paged(source, order):
    return f"{ordered_rows(source, order, offset='offset')} items, {population(source)} total"
