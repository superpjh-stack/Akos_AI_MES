"""Period reports, evidence and comparisons against effective KPI target revisions."""

from collections import defaultdict
from datetime import date
from decimal import Decimal
from math import isfinite

from sqlalchemy import and_, or_, select

from app.api.workspace.policy import global_or_project_scope
from app.db.workspace_models import KpiDefinition, KpiTarget
from app.services.workspace import metrics
from app.services.workspace.kpi_targets import FORMULAS
from app.services.workspace.metric_queries import WORK, ordered_rows, paged, synthetic_count

DAILY_TOTALS = {'actual_hours', 'production_quantity'}


def achievement(actual: float | None, target: float, direction: str) -> float | None:
    if actual is None:
        return None
    numerator, denominator = (actual, target) if direction == 'higher' else (target, actual)
    if denominator == 0:
        return None
    ratio = numerator / denominator * 100
    return round(ratio, 2) if isfinite(ratio) else None


def _target(rows, start, end):
    if not start or not end:
        return None, '목표 비교에는 조회 시작일과 종료일이 필요합니다.'
    candidates = [t for t in rows if t.valid_from <= end and (not t.valid_to or t.valid_to >= start)]
    if not candidates:
        return None, '적용 목표 미설정'
    # A more specific policy must cover the entire period. Partial overrides split the comparison.
    rank = lambda t: (t.project_id is not None, t.process_code is not None)
    best = max(map(rank, candidates))
    for t in candidates:
        if rank(t) == best and t.valid_from <= start and (not t.valid_to or t.valid_to >= end):
            return t, None
    return None, '기간 내 목표가 변경되거나 적용되지 않은 날짜가 있습니다.'


def _compare(definition, rows, value, start, end, as_of):
    row, reason = _target(rows, start, end)
    if row and definition.formula_key in DAILY_TOTALS and start != end:
        row, reason = None, '일 합계 목표는 일별 추이에서 비교합니다.'
    if row and end > as_of:
        row, reason = None, '현재 집계일 이후까지의 기간은 비교할 수 없습니다.'
    result = dict(
        valid_from=None,
        valid_to=None,
        project_id=None,
        process_code=None,
        definition_id=definition.id,
        name=definition.name,
        formula_key=definition.formula_key,
        unit=definition.unit,
        direction=definition.direction,
        actual=value,
        target_id=None,
        target_is_synthetic=None,
        target=None,
        revision=None,
        status='unavailable',
        achievement=None,
        reason=reason,
    )
    if row:
        met = value is not None and (
            value >= row.target if definition.direction == 'higher' else value <= row.target
        )
        result.update(
            valid_from=row.valid_from,
            valid_to=row.valid_to,
            project_id=row.project_id,
            process_code=row.process_code,
            target_id=row.id,
            target_is_synthetic=row.is_synthetic,
            target=row.target,
            revision=row.revision,
            status=('met' if met else 'unmet') if value is not None else 'unavailable',
            achievement=achievement(value, row.target, definition.direction),
            reason='실적 미수집' if value is None else None,
        )
        if value is not None and definition.formula_key in DAILY_TOTALS and start == end == as_of:
            result.update(status='provisional', reason='당일 진행 중 · 마감 전')
    return result


def comparisons(db, domain, filters, report, daily):
    keys = [k for k, v in FORMULAS.items() if v[2] == domain]
    t = KpiTarget
    applicable = [
        t.definition_id == KpiDefinition.id,
        global_or_project_scope(db, t.project_id),
        or_(t.project_id.is_(None), t.project_id == filters.project_id),
        or_(t.process_code.is_(None), t.process_code == getattr(filters, 'process_code', None)),
    ]
    if not filters.include_synthetic:
        applicable.append(~t.is_synthetic)
    if filters.end:
        applicable.append(t.valid_from <= filters.end)
    if filters.start:
        applicable.append(or_(t.valid_to.is_(None), t.valid_to >= filters.start))
    # One snapshot preserves the definition's formula/unit/direction alongside its revisions.
    query = (
        select(KpiDefinition, t)
        .outerjoin(t, and_(*applicable))
        .where(KpiDefinition.formula_key.in_(keys))
        .order_by(KpiDefinition.key)
    )
    targets = defaultdict(list)
    for definition, target in db.execute(query):
        rows = targets[definition]
        if target is not None:
            rows.append(target)
    amounts = {(m.key, m.unit): m.value for m in report['metrics']}
    comparisons, trend = [], []
    for d, rows in targets.items():
        if not d.active and not rows:
            continue
        key = (d.formula_key, d.unit)
        comparisons.append(
            _compare(d, rows, amounts.get(key), filters.start, filters.end, report['as_of'].date())
        )
        for day, value in daily.get(key, []):
            trend.append(dict(day=day, **_compare(d, rows, value, day, day, report['as_of'].date())))
    report.update(comparisons=comparisons, target_trend=trend)
    return report


def productivity(db, filters):
    # Use the dashboard execution population, including its Seoul completion cutoff.
    now, row = metrics._read(
        db,
        filters,
        WORK
        + """
        , src AS (SELECT id, project_id, process_code, unit, work_day, quantity, hours,
                 extract(epoch FROM (ended_at-started_at))/3600 elapsed, synthetic is_synthetic
                 FROM results),
          daily AS (SELECT work_day, unit, sum(quantity) quantity, sum(hours) hours,
                 sum(elapsed) elapsed,count(*) n FROM src GROUP BY work_day,unit)
    """,
        f'{paged("src", "work_day DESC,id DESC")}, {synthetic_count("src")} synthetic_count,'
        f' {ordered_rows("daily", "work_day,unit")} daily',
    )
    sources = [
        metrics.evidence(
            r,
            'process_result',
            f'{r["work_day"]} · {r["process_code"]} · {r["quantity"]} {r["unit"]} · {r["hours"]} h',
            '/process/results',
            project_id=r['project_id'],
            record_id=r['id'],
            tab='results',
        )
        for r in row['items']
    ]
    quantities = defaultdict(Decimal)
    days = defaultdict(lambda: [Decimal(0), Decimal(0), 0])
    daily = defaultdict(list)
    for r in row['daily']:
        day, unit = date.fromisoformat(r['work_day']), r['unit']
        quantities[unit] += Decimal(str(r['quantity']))
        daily['production_quantity', unit].append((day, r['quantity']))
        parts = days[day]
        parts[0] += Decimal(str(r['hours']))
        parts[1] += Decimal(str(r['elapsed']))
        parts[2] += r['n']
    for day, (hours, elapsed, n) in days.items():
        daily['actual_hours', 'h'].append((day, float(hours)))
        daily['lead_time_hours', 'h'].append((day, float(elapsed / n)))
    elapsed = sum(parts[1] for parts in days.values())
    n = row['total']
    kpis = [
        metrics.metric(
            'production_quantity',
            '생산량',
            value,
            unit,
            '조회 기간의 같은 단위 완료 수량 합계 · 목표 비교 단위 1일',
        )
        for unit, value in sorted(quantities.items())
    ]
    if not kpis:
        kpis.append(
            metrics.metric(
                'production_quantity',
                '생산량',
                None,
                '',
                '조회 기간의 같은 단위 완료 수량 합계 · 목표 비교 단위 1일',
            )
        )
    kpis.extend(
        [
            metrics.metric(
                'actual_hours',
                '실적 공수',
                sum(parts[0] for parts in days.values()) if n else None,
                'h',
                '조회 기간의 완료 실적 기록 공수 합계 · 목표 비교 단위 1일',
            ),
            metrics.metric(
                'lead_time_hours',
                '평균 작업 리드타임',
                elapsed / n if n else None,
                'h',
                '종료와 시작의 시간 차 합계 ÷ 실적 건수',
                numerator=elapsed,
                denominator=n,
            ),
            metrics.metric(
                'uptime_rate',
                '설비가동률',
                None,
                '%',
                '가동 구간 시간 ÷ 관측 구간 시간 × 100',
                unavailable_reason='가동·비가동 구간 미수집 (시점 관측만 기록)',
            ),
        ]
    )
    report = metrics._report(now, filters, row, kpis, {}, sources)
    report['trends'] = [
        dict(key=k, unit=u, points=[dict(label=d, value=v) for d, v in points])
        for (k, u), points in daily.items()
    ]
    return comparisons(db, 'productivity', filters, report, daily)


def quality(db, filters):
    report = metrics.quality(db, filters, item_code=filters.item_code, kpi=True)
    for metric in report['metrics'][:2]:
        metric.label = 'FAT ' + metric.label
    for source, row in zip(report['evidence'], report['rows']['items']):
        source['label'] += (
            f' · 최초 {row["first_day"]} {row["first_result"]} → 최종 {row["tested_on"]} {row["final_result"]}'
        )
    report['metrics'].append(
        metrics.metric(
            'shipping_pass_rate',
            '출하 검사 합격률',
            None,
            '%',
            '출하 검사 합격 건수 ÷ 출하 검사 건수 × 100',
            unavailable_reason='출하 검사 판정 미수집',
        )
    )
    # Project.customer_claims stores the customer's prior count. Never treat it as dated incident data.
    claims = report.pop('claim_summary')
    n = claims['total']
    report['metrics'].append(
        metrics.metric(
            'customer_claims',
            '프로젝트당 고객 과거 클레임 평균',
            claims['claims'] / n if n else None,
            '건/프로젝트',
            '수주일 범위의 과거 클레임 입력값 합계 ÷ 입력 프로젝트 수',
            numerator=claims['claims'],
            denominator=n,
            unavailable_reason=None
            if n
            else ('항목별 클레임 기록 없음' if filters.item_code else '입력 프로젝트 없음'),
        )
    )
    report['synthetic_count'] += claims['synthetic_count']
    if filters.evidence_kind == 'claims':
        report['evidence'] = [
            metrics.evidence(
                r,
                'project',
                f'{r["project_code"]} · 고객 과거 클레임 {r["customer_claims"]}건',
                f'/projects/{r["id"]}',
            )
            for r in claims['items']
        ]
        report['rows'] = metrics._page(claims['items'], n, filters)
        report['evidence_total'] = n
    daily = {
        (k, '%'): [(date.fromisoformat(p['label']), p['value']) for p in points]
        for k, points in report['series'].items()
        if k.endswith('_rate')
    }
    report['trends'] = [dict(key=k, unit=u, points=report['series'][k]) for k, u in daily]
    return comparisons(db, 'quality', filters, report, daily)
