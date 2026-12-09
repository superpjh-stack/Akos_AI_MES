"""입고·투입 연결과 현행 승인 문서 요소를 권한 범위에서 조회한다."""

from urllib.parse import urlencode

from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy import Date, and_, cast, func, literal, or_, select, union_all

from app.api.workspace.policy import project_scope
from app.db.models import (
    DocumentElement,
    DocumentRun,
    DocumentVersion,
    FatResult,
    GoodsReceipt,
    Project,
    ProjectDocument,
    PurchaseOrder,
)
from app.db.workspace_models import MaterialUsage, ProcessResult
from app.services import operations
from app.services.workspace.process_queries import _dates, _project_filters
from app.services.workspace.procurement_queries import snapshot_page


def search(db, f):
    o, r, u, p, fat = PurchaseOrder, GoodsReceipt, MaterialUsage, ProcessResult, FatResult
    scope = _project_filters(db, Project.id, f)
    pday = cast(func.timezone('Asia/Seoul', p.started_at), Date)
    semantic = f.mode == 'semantic'
    if semantic and f.kind not in (None, 'document'):
        from app.services.quotes import QuoteError
        raise QuoteError('search_kind', 'AI 의미 검색은 승인 문서에서 사용할 수 있습니다.', 422)
    if f.sample_only:
        scope.extend([Project.project_code.startswith('SAMPLE-LIBRARY-'), Project.is_synthetic])
    selects = []

    def add(
        kind,
        base,
        model,
        project,
        day,
        label,
        description,
        synthetic,
        conditions,
        target,
        lot=None,
        ordinal=None,
        location=None,
        filename=None,
    ):
        if semantic and kind != 'document': return
        if (f.kind and f.kind != kind) or (f.category and kind != 'document'):
            return
        provenance = or_(Project.is_synthetic, *synthetic)
        where = [*scope, *_dates(day, f, timestamp=False), *conditions]
        if not f.include_synthetic:
            where.append(~provenance)
        if f.q and not semantic:
            where.append(
                or_(label.icontains(f.q, autoescape=True), description.icontains(f.q, autoescape=True))
            )
        if f.lot:
            where.append(lot)
        snippet = func.left(description, 650)
        if kind == 'document' and (f.q or f.lot) and not semantic:
            pos = func.strpos(func.lower(description), (f.q or f.lot).lower())
            snippet = func.substr(description, func.greatest(1, pos - 80), 650)
        selects.append(
            base.join(Project, Project.id == project)
            .with_only_columns(
                literal(kind).label('kind'),
                model.id,
                project.label('project_id'),
                Project.project_code,
                Project.name.label("project_name"),
                day.label('day'),
                label.label('label'),
                (description if semantic else snippet).label('description'),
                (location if location is not None else literal(None, JSONB)).label('source_location'),
                (filename if filename is not None else literal(None)).label('source_filename'),
                provenance.label('is_synthetic'),
                target.label('target'),
                (ordinal if ordinal is not None else literal(0)).label('ordinal'),
                maintain_column_froms=True,
            )
            .where(*where)
        )

    uses = (
        select(u)
        .join(r, r.id == u.receipt_id)
        .join(o, and_(o.id == r.purchase_id, o.project_id == u.project_id))
    )
    result_join = and_(p.id == u.result_id, p.project_id == u.project_id)
    lot_uses = uses.with_only_columns(u.result_id).where(
        u.cancelled_at.is_(None), project_scope(db, u.project_id), r.lot == f.lot
    )
    if not f.include_synthetic:
        lot_uses = lot_uses.where(~u.is_synthetic, ~o.is_synthetic, ~r.is_synthetic)
    process_lot = or_(p.lot == f.lot, p.id.in_(lot_uses))
    part_matches = select(p.part_code).where(
        p.project_id == fat.project_id, p.cancelled_at.is_(None), p.part_code.is_not(None), process_lot
    )
    if not f.include_synthetic:
        part_matches = part_matches.where(~p.is_synthetic)
    # A FAT product-code match is related evidence, never a verified FAT-to-LOT identifier.
    add(
        'receipt',
        select(r).join(o, o.id == r.purchase_id),
        r,
        o.project_id,
        r.received_on,
        r.lot,
        func.concat(o.material, ' · ', o.reference, ' · ', r.reference),
        [o.is_synthetic, r.is_synthetic],
        [],
        o.id,
        r.lot == f.lot,
    )
    add(
        'usage',
        uses.join(p, result_join),
        u,
        u.project_id,
        pday,
        r.lot,
        func.concat(o.material, ' → ', p.process_code, ' · 산출 LOT ', func.coalesce(p.lot, '미기록')),
        [o.is_synthetic, r.is_synthetic, u.is_synthetic, p.is_synthetic],
        [u.cancelled_at.is_(None), p.cancelled_at.is_(None)],
        u.id,
        or_(r.lot == f.lot, p.lot == f.lot),
    )
    add(
        'process',
        select(p),
        p,
        p.project_id,
        pday,
        p.process_code,
        func.concat(
            '산출 LOT ', func.coalesce(p.lot, '미기록'), ' · 부품 ', func.coalesce(p.part_code, '미기록')
        ),
        [p.is_synthetic],
        [p.cancelled_at.is_(None)],
        p.id,
        process_lot,
    )
    fat_text = func.concat(
        fat.result,
        ' · ',
        fat.standard,
        ' · 제품 ',
        func.coalesce(fat.product_code, '미기록'),
        ' · 동일 프로젝트의 공정 부품 코드와 일치 (LOT 직접 연결 미기록)' if f.lot else '',
    )
    add(
        'fat',
        select(fat),
        fat,
        fat.project_id,
        fat.tested_on,
        fat.item_code,
        fat_text,
        [fat.is_synthetic],
        [],
        fat.id,
        fat.product_code.in_(part_matches),
    )
    if not f.kind or f.kind == 'document':
        v, run, doc, elem = DocumentVersion, DocumentRun, ProjectDocument, DocumentElement
        # Choose the effective revision BEFORE approval/synthetic/date/text filtering.
        current = (
            select(
                v.id,
                v.project_id,
                v.document_id,
                v.revision,
                v.review_status,
                v.effective_on,
                v.is_synthetic,
                v.created_at,
                func.row_number().over(partition_by=v.document_id, order_by=v.revision.desc()).label('rank'),
            )
            .where(
                project_scope(db, v.project_id),
                v.review_status.in_(['approved', 'withdrawn']),
                or_(v.effective_on.is_(None), v.effective_on <= operations.today()),
            )
            .cte('current_doc')
        )
        c = current.c
        latest = (
            select(func.max(run.id))
            .where(run.version_id == c.id, run.project_id == c.project_id)
            .correlate(current)
            .scalar_subquery()
        )
        base = (
            select(elem)
            .join(run, run.id == elem.run_id)
            .join(current, and_(run.version_id == c.id, run.project_id == c.project_id))
            .join(doc, and_(doc.id == c.document_id, doc.project_id == c.project_id))
        )
        content = func.coalesce(elem.reviewed_text, elem.original_text)
        title = func.concat(doc.title, ' · ', doc.category, ' · Rev.', c.revision, ' · 항목 ', elem.ordinal)
        day = func.coalesce(c.effective_on, cast(func.timezone('Asia/Seoul', c.created_at), Date))
        where = [
            c.rank == 1,
            c.review_status == 'approved',
            run.id == latest,
            run.status == 'ready',
            elem.checked,
            elem.project_id == c.project_id,
        ]
        if f.category:
            where.append(doc.category == f.category)
        add(
            'document',
            base,
            elem,
            c.project_id,
            day,
            title,
            content,
            [c.is_synthetic, doc.is_synthetic, run.is_synthetic, elem.is_synthetic],
            where,
            c.id,
            content.icontains(f.lot or '', autoescape=True),
            elem.ordinal,
            elem.location,
            select(v.filename).where(v.id == c.id).correlate(current).scalar_subquery(),
        )
    if not selects:
        return {'items': [], 'total': 0, 'page': f.page, 'page_size': f.page_size}
    rows = union_all(*selects).cte() if len(selects) > 1 else selects[0].cte()
    if semantic:
        if not f.q or len(f.q.strip()) < 2:
            from app.services.quotes import QuoteError
            raise QuoteError('search_question', '찾고 싶은 내용을 두 글자 이상 입력하세요.', 422)
        candidates = [dict(row) for row in db.execute(select(rows).limit(10001)).mappings()]
        if len(candidates) > 10000:
            from app.services.quotes import QuoteError
            raise QuoteError('search_scope', '검색 범위가 큽니다. 프로젝트나 자료 종류를 선택하세요.', 422)
        from app.documents.intelligence import rank
        ranked = rank(f.q, [row | {'element_id': row['id'], 'content': row['description'], 'search_context':row['project_name'] + ' ' + row['label']} for row in candidates])
        for row in ranked:
            row['description'] = row.pop('text')
            row.pop('element_id', None)
        start = (f.page - 1) * f.page_size
        page = {'items': ranked[start:start+f.page_size], 'total':len(ranked), 'page':f.page,'page_size':f.page_size}
    else:
        page = snapshot_page(db, rows, f, ('day', 'kind', 'id'))
    for hit in page['items']:
        kind, project, target = hit['kind'], hit['project_id'], hit.pop('target')
        ordinal = hit.pop('ordinal')
        paths = {
            'receipt': '/procurement/materials',
            'usage': '/process/results',
            'process': '/process/results',
            'document': f'/projects/{project}',
            'fat': '/fat/results',
        }
        query = {'project_id': project, 'record_id': target}
        if kind == 'document':
            query = {
                'tab': 'documents',
                'version_id': target,
                'approved_only': 'true',
                'offset': (ordinal - 1) // 20 * 20,
            }
        if kind in ('usage', 'process'):
            query['tab'] = 'material-usages' if kind == 'usage' else 'results'
        if kind == 'receipt':
            query['receipt_id'] = hit['id']
        if hit['is_synthetic']:
            query['include_synthetic'] = 'true'
        hit['href'] = paths[kind] + '?' + urlencode(query)
    return page


def demo_projects(db):
    from app.api.workspace.data_contracts import DataFilters
    from app.services.workspace.data import document_queue_rows
    projects = db.scalars(select(Project).where(project_scope(db,Project.id),Project.is_synthetic,Project.project_code.startswith('SAMPLE-LIBRARY-')).order_by(Project.project_code)).all()
    result=[]
    for project in projects:
        rows=db.execute(document_queue_rows(db,DataFilters(project_id=project.id,include_synthetic=True))).mappings().all()
        documents=db.scalar(select(func.count()).select_from(ProjectDocument).where(ProjectDocument.project_id==project.id))
        result.append({'id':project.id,'project_code':project.project_code,'name':project.name,
            'documents':documents,'versions':len(rows),
            'searchable':sum(bool(row['is_current']) and row['run_status']=='ready' for row in rows),
            'review':sum(row['review_status']=='draft' for row in rows)})
    return {'items':result}
