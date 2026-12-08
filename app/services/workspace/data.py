"""권한·기간·가상 여부가 동일한 원자료에서 집계, 미리보기, 파일을 만든다."""

import csv
import hashlib
import unicodedata
from datetime import datetime
from io import BytesIO, StringIO
from zoneinfo import ZoneInfo

from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from sqlalchemy import Date, Text, and_, case, cast, func, literal, or_, select
from sqlalchemy.dialects.postgresql import aggregate_order_by

from app.api.workspace.data_contracts import FIELDS
from app.db.models import FatResult, Project, PurchaseOrder, Quote, Settlement
from app.db.workspace_models import ProcessResult
from app.services.quotes import QuoteError
from app.services.workspace.process_queries import _dates, _project_filters
from app.services.workspace.procurement_queries import snapshot_page

SEOUL = ZoneInfo('Asia/Seoul')
EXPORT_LIMIT = 10_000
SOURCES = {
    'purchases': (PurchaseOrder, 'ordered_on', '/procurement/orders'),
    'fat': (FatResult, 'tested_on', '/fat/results'),
    'process': (ProcessResult, 'started_at', '/process/results?tab=results'),
}


def source(db, f):
    model, date_field, path = SOURCES[f.area]
    day = getattr(model, date_field)
    if f.area == 'process':
        day = cast(func.timezone('Asia/Seoul', day), Date)
    synthetic = or_(Project.is_synthetic, model.is_synthetic)
    conditions = _project_filters(db, model.project_id, f) + _dates(day, f, timestamp=False)
    if not f.include_synthetic:
        conditions.append(~synthetic)
    if f.area == 'process':
        conditions.append(model.cancelled_at.is_(None))
    separator = '&' if '?' in path else '?'
    href = func.concat(
        path,
        separator,
        'project_id=',
        model.project_id,
        '&record_id=',
        model.id,
        case((synthetic, '&include_synthetic=true'), else_=''),
    ).label('source_href')
    columns = [getattr(model, key) for key in FIELDS[f.area] if key not in ('is_synthetic', 'source_href')]
    return (
        select(*columns, synthetic.label('is_synthetic'), href, day.label('day'))
        .join(Project, Project.id == model.project_id)
        .where(*conditions)
        .cte('records')
    )


def json_rows(rows):
    # JSON numeric conversion must not round decimal quantities in the database driver.
    cols = [
        cast(column, Text).label(column.name) if column.name in ('quantity', 'hours') else column
        for column in rows.c
    ]
    return select(*cols).cte()


def preview(db, f):
    rows = source(db, f)
    checksum = func.md5(cast(rows.table_valued(), Text))
    ordered_delimiter = aggregate_order_by(literal(''), rows.c.day.desc(), rows.c.id.desc())
    digest = select(
        func.md5(func.coalesce(func.string_agg(checksum, ordered_delimiter), ''))
    ).scalar_subquery()
    page = snapshot_page(db, json_rows(rows), f, ('day', 'id'), {'snapshot': digest})
    return page | {'fields': FIELDS[f.area], 'as_of': datetime.now(SEOUL)}


def series(db, f):
    rows = source(db, f)
    bucket = cast(func.date_trunc(f.aggregation, rows.c.day), Date)
    if f.metric == 'promise_days':
        measure = rows.c.promised_on - rows.c.ordered_on
        value = func.avg(measure)
    elif f.metric == 'failure_rate':
        measure = case((rows.c.result == 'FAIL', 100), else_=0)
        value = func.avg(measure)
    elif f.metric == 'actual_hours':
        measure = rows.c.hours
        value = func.sum(measure)
    else:
        measure = rows.c.id
        value = func.count()
    groups = select(bucket.label('label'), value.label('value')).group_by(bucket).subquery()
    points = select(
        func.jsonb_agg(aggregate_order_by(func.to_jsonb(groups.table_valued()), groups.c.label))
    ).scalar_subquery()
    extras = {
        'points': points,
        'synthetic_count': select(func.count())
        .select_from(rows)
        .where(rows.c.is_synthetic)
        .scalar_subquery(),
        'missing_count': select(func.count()).select_from(rows).where(measure.is_(None)).scalar_subquery(),
    }
    page = snapshot_page(db, json_rows(rows), f, ('day', 'id'), extras)
    return page | {'as_of': datetime.now(SEOUL), 'points': page['points'] or []}


def spreadsheet_text(value: str) -> str:
    for c in value:
        if c.isspace() or unicodedata.category(c) in ('Cc', 'Cf'):
            continue
        if c in '=+-@':
            return "'" + value
        break
    return value


def export_file(db, f):
    rows = source(db, f)
    fields = f.fields
    selected = db.execute(
        select(
            *(rows.c[k] for k in fields),
            rows.c.is_synthetic.label('_synthetic'),
            func.md5(cast(rows.table_valued(), Text)).label('_digest'),
        )
        .order_by(rows.c.day.desc(), rows.c.id.desc())
        .limit(EXPORT_LIMIT + 1)
    ).all()
    if len(selected) > EXPORT_LIMIT:
        raise QuoteError('export_limit', '10,000건을 초과했습니다. 프로젝트 또는 기간을 줄여주세요.', 422)
    if f.snapshot:
        digest = hashlib.md5(
            ''.join(r[-1] for r in selected).encode('ascii'), usedforsecurity=False
        ).hexdigest()
        if digest != f.snapshot:
            raise QuoteError(
                'stale_preview', '원자료가 변경됐습니다. 미리보기를 갱신한 후 다시 내려받으세요.', 409
            )
    as_of = datetime.now(SEOUL)
    meta = [
        ('영역', f.area),
        ('원자료 화면', SOURCES[f.area][2]),
        ('프로젝트', f.project_id or '권한 범위 전체'),
        ('시작일', f.start or '전체'),
        ('종료일', f.end or '전체'),
        ('기준 시각 (서울)', as_of.isoformat()),
        ('가상 조회 조건', '가상 포함' if f.include_synthetic else '가상 제외'),
        ('가상 행', sum(r[-2] for r in selected)),
        ('조회 건수', len(selected)),
        ('선택 필드', ','.join(fields)),
    ]

    def values(row):
        for value in row[:-2]:
            if isinstance(value, str):
                value = spreadsheet_text(value)
            elif isinstance(value, datetime):
                value = value.astimezone(SEOUL)
                value = value.isoformat() if f.format == 'csv' else value.replace(tzinfo=None)
            yield value

    if f.format == 'csv':
        buffer = StringIO(newline='')
        writer = csv.writer(buffer)
        writer.writerows(meta)
        writer.writerow([])
        writer.writerow(fields)
        writer.writerows(values(row) for row in selected)
        return buffer.getvalue().encode('utf-8-sig')
    book = Workbook()
    data = book.active
    data.title = '데이터'
    data.append(fields)
    for i, row in enumerate(selected, 2):
        for j, value in enumerate(values(row), 1):
            if isinstance(value, str):
                cell = data.cell(
                    i, j, ILLEGAL_CHARACTERS_RE.sub('', value).translate({0xFFFE: None, 0xFFFF: None})
                )
                cell.data_type = 's'
            else:
                data.cell(i, j, value)
    metadata = book.create_sheet('조회 조건')
    for m in meta:
        metadata.append(m)
    out = BytesIO()
    book.save(out)
    return out.getvalue()


def training(db, f):
    p, s = Project, Settlement
    has_cost = s.actual_cost.is_not(None)
    has_days = s.actual_days.is_not(None)
    confirmed = select(Quote.id).where(Quote.project_id == p.id, Quote.status == 'confirmed').exists()
    learnable = and_(
        p.status == 'done',
        func.coalesce(s.actual_cost != 0, False),
        func.coalesce(s.actual_days != 0, False),
        confirmed,
    )
    where = _project_filters(db, p.id, f) + _dates(p.created_at, f, timestamp=True)
    if not f.include_synthetic:
        where.append(~p.is_synthetic)
    if f.status:
        where.append(p.status == 'done' if f.status == 'done' else p.status != 'done')
    rows = (
        select(
            p.id,
            p.project_code,
            p.status,
            p.is_synthetic,
            has_cost.label('has_actual_cost'),
            has_days.label('has_actual_days'),
            confirmed.label('has_confirmed_quote'),
            func.coalesce(s.actual_cost != 0, False).label('cost_usable'),
            func.coalesce(s.actual_days != 0, False).label('days_usable'),
            learnable.label('learnable'),
        )
        .outerjoin(s, s.project_id == p.id)
        .where(*where)
        .cte()
    )
    counts = {
        'cost_missing': ~rows.c.has_actual_cost,
        'days_missing': ~rows.c.has_actual_days,
        'paired_truth': rows.c.has_actual_cost & rows.c.has_actual_days,
        'learnable_count': rows.c.learnable,
    }
    extras = {
        k: select(func.count()).select_from(rows).where(expr).scalar_subquery() for k, expr in counts.items()
    }
    extras['candidate_count'] = select(func.count()).select_from(rows).scalar_subquery()
    filtered = rows
    if f.readiness:
        filtered = select(rows).where(rows.c.learnable if f.readiness == 'ready' else ~rows.c.learnable).cte()
    return snapshot_page(db, filtered, f, ('learnable', 'id'), extras, ascending=('learnable',)) | {'as_of': datetime.now(SEOUL)}


def sources(db, f):
    from app.db.models import DocumentRun, DocumentVersion, IngestionBatch

    p, v, batch, run = Project, DocumentVersion, IngestionBatch, DocumentRun
    where = _project_filters(db, p.id, f)
    if not f.include_synthetic:
        where.append(~p.is_synthetic)

    def count(model, *extra):
        cond = [model.project_id == p.id, *_dates(model.created_at, f, timestamp=True), *extra]
        if not f.include_synthetic:
            cond.append(~model.is_synthetic)
        return select(func.count()).select_from(model).where(*cond).correlate(p).scalar_subquery()

    latest = (
        select(run.status)
        .where(run.version_id == v.id, run.project_id == v.project_id)
        .order_by(run.id.desc())
        .limit(1)
        .correlate(v)
        .scalar_subquery()
    )
    rows = (
        select(
            p.id,
            p.project_code,
            p.is_synthetic,
            count(batch).label('batches'),
            count(v).label('versions'),
            count(v, v.review_status == 'draft', latest == 'ready').label('awaiting_review'),
            count(v, latest == 'failed').label('failed'),
        )
        .where(*where)
        .cte()
    )
    summary = select(func.jsonb_build_object(
        'versions', func.coalesce(func.sum(rows.c.versions), 0),
        'awaiting_review', func.coalesce(func.sum(rows.c.awaiting_review), 0),
        'failed', func.coalesce(func.sum(rows.c.failed), 0),
        'batches', func.coalesce(func.sum(rows.c.batches), 0),
    )).select_from(rows).scalar_subquery()
    page = snapshot_page(db, rows, f, ('failed', 'awaiting_review', 'id'), {'summary': summary})
    if page['items']:
        documents = document_queue_rows(db, f).subquery()
        grouped = select(documents.c.project_id, documents.c.category,
            func.count().label('versions'),
            func.count().filter(and_(documents.c.review_status == 'draft', documents.c.run_status == 'ready')).label('awaiting_review'),
            func.count().filter(documents.c.run_status == 'failed').label('failed'),
            func.count().filter(documents.c.is_current).label('current'),
        ).where(documents.c.project_id.in_([r['id'] for r in page['items']])).group_by(documents.c.project_id, documents.c.category)
        categories = {}
        for row in db.execute(grouped).mappings():
            record = dict(row)
            categories.setdefault(record.pop('project_id'), []).append(record)
        for row in page['items']:
            row['categories'] = categories.get(row['id'], [])
    return page


def document_queue_rows(db, f):
    from sqlalchemy.orm import aliased
    from app.db.models import DocumentVersion, ProjectDocument, DocumentRun
    from app.services.operations import today
    v, d, r = DocumentVersion, ProjectDocument, DocumentRun
    newer = aliased(v)
    effective = or_(v.effective_on.is_(None), v.effective_on <= today())
    successor = select(newer.id).where(newer.document_id == v.document_id,
        newer.revision > v.revision, newer.review_status.in_(['approved', 'withdrawn']),
        or_(newer.effective_on.is_(None), newer.effective_on <= today()))
    current = and_(v.review_status == 'approved', effective, ~successor.exists())
    latest = select(r.status).where(r.version_id == v.id, r.project_id == v.project_id).order_by(r.id.desc()).limit(1).correlate(v).scalar_subquery()
    synthetic = or_(Project.is_synthetic, d.is_synthetic, v.is_synthetic)
    where = [*_project_filters(db, v.project_id, f), *_dates(v.created_at, f, timestamp=True)]
    if not f.include_synthetic:
        where.append(~synthetic)
    return select(v.id, v.project_id, Project.project_code, d.title, d.category, v.revision,
        v.review_status, latest.label('run_status'), current.label('is_current'), synthetic.label('is_synthetic'), v.created_at,
    ).join(Project, Project.id == v.project_id).join(d, and_(d.id == v.document_id, d.project_id == v.project_id)).where(*where)


def document_queue(db, f):
    rows = document_queue_rows(db, f).subquery()
    query = select(rows)
    if f.category:
        query = query.where(rows.c.category == f.category)
    if f.processing == 'review':
        query = query.where(rows.c.review_status == 'draft', rows.c.run_status == 'ready')
    elif f.processing == 'failed':
        query = query.where(rows.c.run_status == 'failed')
    elif f.processing == 'current':
        query = query.where(rows.c.is_current)
    return snapshot_page(db, query.cte(), f, ('created_at', 'id'))
