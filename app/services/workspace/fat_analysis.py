"""Project-scoped FAT result lists, frequency ranking and failure evidence."""
from sqlalchemy import func, select
from sqlalchemy.orm import aliased

from app.api.workspace.fat_contracts import FailedTest
from app.api.workspace.policy import project_scope
from app.db.models import FatResult, Project
from app.services.operations import fat_row
from app.services.workspace.metric_queries import ordered_json_query
from app.services.workspace.process_queries import _dates, _page, _project_filters


def failure_analysis(db, filters, *, collect_sources=False):
    f = FatResult
    query = select(f).join(Project, Project.id == f.project_id).where(*_project_filters(db, f.project_id, filters),
                            *_dates(f.tested_on, filters, timestamp=False))
    if filters.item:
        query = query.where(f.item_code == filters.item)
    if not filters.include_synthetic:
        query = query.where(~f.is_synthetic, ~Project.is_synthetic)

    # One SQL statement gives all aggregates and the evidence page the same MVCC snapshot.
    trials = query.with_only_columns(*(col for col in f.__table__.c if col.name != 'is_synthetic'),
                                     (f.is_synthetic | Project.is_synthetic).label('is_synthetic')).cte('trials')
    failed = select(trials).where(trials.c.result == 'FAIL').cte('failed')
    counts = select(failed.c.item_code, failed.c.project_id, func.count().label('n')).group_by(
        failed.c.item_code, failed.c.project_id).subquery()
    groups = select(counts.c.item_code.label('item'), func.sum(counts.c.n).label('count'),
                    func.count().filter(counts.c.n > 1).label('repeat_projects')).group_by(counts.c.item_code).subquery()
    actions = select(failed.c.action, func.count().label('n')).group_by(failed.c.action).subquery()
    page = select(*(failed.c[key] for key in FailedTest.model_fields)).order_by(
        failed.c.tested_on.desc(), failed.c.id.desc()
    ).offset((filters.page - 1) * filters.page_size).limit(filters.page_size).subquery()

    statement = select(
        func.count().label('test_count'),
        func.count().filter(trials.c.is_synthetic).label('synthetic_count'),
        func.count().filter(trials.c.result == 'FAIL').label('failure_count'),
        ordered_json_query(groups, groups.c.count.desc(), groups.c.item).label('groups'),
        select(func.jsonb_object_agg(actions.c.action, actions.c.n)).scalar_subquery().label('actions'),
        ordered_json_query(page, page.c.tested_on.desc(), page.c.id.desc()).label('items'),
    ).select_from(trials)
    if collect_sources:
        refs = select(trials.c.id, trials.c.is_synthetic).subquery()
        statement = statement.add_columns(ordered_json_query(refs, refs.c.id.desc()).label('source_ids'))
    row = db.execute(statement).one()
    ranking = row.groups or []
    cumulative = 0
    for group in ranking:
        cumulative += group['count']
        group['cumulative_percent'] = 100 * cumulative / row.failure_count
    history = dict(items=row.items or [], total=row.failure_count, page=filters.page, page_size=filters.page_size)
    sources = {'source_ids': row.source_ids or []} if collect_sources else {}
    return dict(**sources, synthetic_count=row.synthetic_count, test_count=row.test_count, failure_count=row.failure_count, groups=ranking,
                actions=row.actions or {}, history=history)


def result_list(db, filters):
    f, successor = FatResult, aliased(FatResult)
    later = select(successor.id).where(successor.previous_id == f.id, successor.project_id == f.project_id)
    if not filters.include_synthetic:
        later = later.where(~successor.is_synthetic)
    latest = ~later.exists()
    query = select(f, Project, latest.label('latest')).join(Project, Project.id == f.project_id).where(
        *_project_filters(db, f.project_id, filters), *_dates(f.tested_on, filters, timestamp=False))
    if not filters.include_synthetic:
        query = query.where(~f.is_synthetic, ~Project.is_synthetic)
    if filters.project_code:
        query = query.where(Project.project_code.icontains(filters.project_code, autoescape=True))
    if filters.tested_on:
        query = query.where(f.tested_on == filters.tested_on)
    if filters.latest_only:
        query = query.where(latest)
    if filters.record_id:
        query = query.where(f.id == filters.record_id)
    if filters.result:
        query = query.where(f.result == filters.result)
    if filters.item:
        query = query.where(f.item_code == filters.item)
    if filters.page is None:
        return [fat_row(row, () if last else (row.id,)) | {
            'project_code': project.project_code, 'project_name': project.name,
        } for row, project, last in db.execute(query.order_by(Project.id.desc(), f.id.desc()))]
    page = _page(db, query, filters, (f.tested_on.desc(), f.id.desc()))
    # Walk only the ancestors of this page, in batches, for the retest number.
    parents = {row.id: row.previous_id for row, _, _ in page['items']}
    missing = set(parents.values()) - set(parents) - {None}
    while missing:
        ancestors = select(f.id, f.previous_id).where(f.id.in_(missing), project_scope(db, f.project_id))
        if not filters.include_synthetic:
            ancestors = ancestors.where(~f.is_synthetic)
        found = dict(db.execute(ancestors).all())
        parents.update(found)
        missing = set(found.values()) - set(parents) - {None}
    items = []
    for row, project, last in page['items']:
        ancestor, visited = row.previous_id, set()
        while ancestor is not None and ancestor in parents and ancestor not in visited:
            visited.add(ancestor)
            ancestor = parents[ancestor]
        items.append(fat_row(row, () if last else (row.id,)) | {
            'project_code': project.project_code, 'project_name': project.name, 'retest_count': len(visited)})
    return page | {'items': items}
