"""기준정보 개정, 승인 및 자료실 근거 연결."""

from contextlib import contextmanager
from datetime import datetime
from zoneinfo import ZoneInfo

from sqlalchemy import and_, func, literal, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import aliased

from app.api.workspace.policy import actor, project_scope, require_project
from app.db.models import DocumentVersion, Project
from app.db.workspace_models import MasterCode, QualityStandard, WorkStandard
from app.services import auth
from app.services.quotes import QuoteError

MODELS = {'codes': MasterCode, 'quality': QualityStandard, 'standards': WorkStandard}
DUPLICATE_CONSTRAINTS = {
    'uq_master_code_group_code', 'uq_quality_standard_revision', 'uq_work_standard_revision',
}
SORTS = {'code', 'created_at'}
SEOUL = ZoneInfo('Asia/Seoul')


def _conflict():
    return QuoteError('version_conflict', '다른 사용자가 수정했습니다. 다시 조회하세요.', 409)


def _newer(model, on=None, *, include_synthetic=True):
    newer = aliased(model)
    stmt = select(newer.id).where(
        newer.code == model.code,
        newer.revision > model.revision,
        or_(include_synthetic, ~newer.is_synthetic),
    )
    if on is not None:
        if model is QualityStandard:
            stmt = stmt.where(newer.valid_from <= on)
        else:
            stmt = stmt.where(newer.status == 'approved', newer.effective_on <= on)
    return stmt.exists()


def _active_on(model, on):
    end_of_day = datetime.combine(on, datetime.max.time(), SEOUL)
    return or_(model.active, func.coalesce(model.deactivated_at > end_of_day, False))


def quality_standard_on(on, *, include_synthetic=False, active=True):
    return and_(
        QualityStandard.valid_from <= on,
        or_(QualityStandard.valid_to.is_(None), QualityStandard.valid_to >= on),
        _active_on(QualityStandard, on) == active,
        or_(include_synthetic, ~QualityStandard.is_synthetic),
        ~_newer(QualityStandard, on, include_synthetic=include_synthetic),
    )


def lock_quality_code(db, code):
    key = func.hashtextextended('workspace:quality-standard:' + code, 0)
    db.execute(select(func.pg_advisory_xact_lock(key)))


def work_standard_on(on, *, include_synthetic=False, active=True):
    return and_(
        WorkStandard.status == 'approved',
        WorkStandard.effective_on <= on,
        _active_on(WorkStandard, on) == active,
        or_(include_synthetic, ~WorkStandard.is_synthetic),
        ~_newer(WorkStandard, on, include_synthetic=include_synthetic),
    )


def lock_work_standard_code(db, code):
    # Approval, retirement and condition saves must serialize for every revision of a code.
    key = func.hashtextextended('workspace:work-standard:' + code, 0)
    db.execute(select(func.pg_advisory_xact_lock(key)))


def locked_work_standard(db, row_id):
    code = db.scalar(select(WorkStandard.code).where(WorkStandard.id == row_id))
    if code is None:
        raise QuoteError('not_found', '작업표준 개정을 찾을 수 없습니다.', 404)
    lock_work_standard_code(db, code)
    return db.scalar(select(WorkStandard).where(WorkStandard.id == row_id)
                     .with_for_update().execution_options(populate_existing=True))


def _retire_eligible():
    # An approval may still apply today, or be scheduled before a successor.
    first_day = func.greatest(datetime.now(SEOUL).date(), WorkStandard.effective_on)
    return and_(
        WorkStandard.status == 'approved',
        ~_newer(WorkStandard, first_day, include_synthetic=WorkStandard.is_synthetic),
    )


def _locked(db, model, row_id, version, *, deactivating=False):
    stmt = select(model).where(model.id == row_id).with_for_update().execution_options(populate_existing=True)
    if model is QualityStandard:
        code = db.scalar(select(model.code).where(model.id == row_id))
        if code is not None:
            lock_quality_code(db, code)
    row = locked_work_standard(db, row_id) if model is WorkStandard else db.scalar(stmt)
    if row is None:
        raise QuoteError('not_found', '기준정보를 찾을 수 없습니다.', 404)
    if row.version != version:
        raise _conflict()
    if model is not MasterCode:
        eligible = ~_newer(model)
        if deactivating and isinstance(row, WorkStandard) and row.status == 'approved':
            eligible = _retire_eligible()
        if not db.scalar(select(eligible).where(model.id == row_id)):
            raise _conflict()
    return row


def _document(db, version_id, *, required=False):
    if version_id is None:
        return None
    stmt = (
        select(DocumentVersion, Project.is_synthetic)
        .join(Project, Project.id == DocumentVersion.project_id)
        .where(DocumentVersion.id == version_id, project_scope(db, DocumentVersion.project_id))
    )
    result = db.execute(stmt).one_or_none()
    if result is None and required:
        raise QuoteError('not_found', '접근 가능한 자료 버전을 찾을 수 없습니다.', 404)
    if result is not None and required:
        require_project(db, result[0].project_id)
    return result


def _document_link(doc):
    return {
        'kind': 'document_version', 'id': doc.id, 'project_id': doc.project_id,
        'revision': doc.revision, 'label': doc.filename,
        'href': f'/projects/{doc.project_id}?tab=documents&version_id={doc.id}',
    }


def _serialize(row, *, current=True, active_on=None, can_retire=False, document=None):
    record = {
        column.key: getattr(row, column.key)
        for column in row.__table__.columns
    }
    record['is_current'] = current
    if active_on is not None:
        record['is_active_on'] = active_on
    if isinstance(row, WorkStandard):
        record['can_retire'] = can_retire
        record['document'] = _document_link(document) if document is not None else None
        if document is None and row.document_version_id is not None:
            record['document_version_id'] = None
    return record


def _response(db, row):
    model = type(row)
    current = model is MasterCode or not db.scalar(select(_newer(model)).where(model.id == row.id))
    if isinstance(row, WorkStandard):
        document = _document(db, row.document_version_id)
        can_retire = row.active and db.scalar(select(_retire_eligible()).where(model.id == row.id))
        return _serialize(row, current=current, can_retire=can_retire, document=document[0] if document else None)
    return _serialize(row, current=current)


@contextmanager
def _write(db):
    try:
        with db.begin_nested():
            yield
    except IntegrityError as error:
        constraint = getattr(getattr(error.orig, 'diag', None), 'constraint_name', None)
        if constraint in DUPLICATE_CONSTRAINTS:
            raise QuoteError('duplicate_code', '이미 등록된 코드입니다.', 409) from error
        raise


def _persist(db, row, action):
    db.flush()
    auth.log(db, actor(db), f'master.{action}', f'{row.__tablename__}:{row.id}',
             details={'is_synthetic': row.is_synthetic})
    return _response(db, row)


def list_rows(db, kind, filters):
    model = MODELS[kind]
    if filters.sort not in SORTS:
        raise QuoteError('invalid_sort', '지원하지 않는 정렬 항목입니다.', 422)
    current = literal(True) if model is MasterCode else ~_newer(model)
    active_on = literal(None)
    conditions = [] if filters.include_synthetic else [~model.is_synthetic]
    for key in ('group', 'code', 'product_code', 'process_code', 'revision', 'status'):
        value = getattr(filters, key)
        if value is not None and hasattr(model, key):
            conditions.append(getattr(model, key) == value)
    if model is QualityStandard and filters.name:
        conditions.append(model.name.icontains(filters.name, autoescape=True))
    if model is MasterCode and filters.name:
        conditions.append(or_(model.code.icontains(filters.name, autoescape=True),
                              model.label.icontains(filters.name, autoescape=True),
                              model.specification.icontains(filters.name, autoescape=True)))
    if model is not MasterCode and filters.applied_on:
        on = filters.applied_on
        active_on = _active_on(model, on)
        if model is WorkStandard:
            conditions.append(work_standard_on(
                on, include_synthetic=filters.include_synthetic, active=filters.active is not False,
            ))
        else:
            conditions.append(quality_standard_on(
                on, include_synthetic=filters.include_synthetic, active=filters.active is not False,
            ))
    elif filters.active is not None:
        conditions.append(model.active == filters.active)
    if filters.start:
        conditions.append(model.created_at >= datetime.combine(filters.start, datetime.min.time(), SEOUL))
    if filters.end:
        conditions.append(model.created_at <= datetime.combine(filters.end, datetime.max.time(), SEOUL))
    if filters.project_id is not None:
        require_project(db, filters.project_id)
        if model is WorkStandard:
            conditions.append(model.document_version_id.in_(
                select(DocumentVersion.id).where(DocumentVersion.project_id == filters.project_id)
            ))
    stmt = select(model).where(*conditions)
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    can_retire = and_(model.active, _retire_eligible()) if model is WorkStandard else literal(False)
    stmt = stmt.add_columns(current.label('is_current'), active_on.label('is_active_on'),
                            can_retire.label('can_retire'))
    sort = model.created_at.desc() if filters.sort == 'created_at' else model.code.asc()
    rows = db.execute(stmt.order_by(sort, model.id.desc()).offset(
        (filters.page - 1) * filters.page_size
    ).limit(filters.page_size)).all()
    documents = {}
    if model is WorkStandard:
        ids = {row.document_version_id for row, *_ in rows if row.document_version_id is not None}
        if ids:
            documents = {doc.id: doc for doc in db.scalars(
                select(DocumentVersion).where(DocumentVersion.id.in_(ids), project_scope(db, DocumentVersion.project_id))
            )}
    return {
        'items': [
            _serialize(row, current=is_current, active_on=is_active_on, can_retire=retire,
                       document=documents.get(row.document_version_id) if model is WorkStandard else None)
            for row, is_current, is_active_on, retire in rows
        ],
        'total': total, 'page': filters.page, 'page_size': filters.page_size,
    }


def _values(db, model, payload):
    data = payload.model_dump(exclude={'version'})
    if model is QualityStandard:
        data['approved_by'] = actor(db)
    if model is WorkStandard:
        result = _document(db, payload.document_version_id, required=True)
        data['is_synthetic'] = bool(result and (result[0].is_synthetic or result[1]))
    return data


def create(db, model, payload):
    if model is QualityStandard:
        lock_quality_code(db, payload.code)
    if model is WorkStandard:
        lock_work_standard_code(db, payload.code)
    with _write(db):
        row = model(**_values(db, model, payload))
        db.add(row)
        return _persist(db, row, 'created')


def update(db, model, row_id, payload):
    row = _locked(db, model, row_id, payload.version)
    if model is not MasterCode and row.code != payload.code:
        raise QuoteError('immutable_code', '개정할 때 기준 코드를 변경할 수 없습니다.', 422)
    data = _values(db, model, payload)
    with _write(db):
        if model is QualityStandard or (model is WorkStandard and (row.status == 'approved' or not row.active)):
            # Keep all fields and the primary key of the approved revision intact.
            revision = model(**data, revision=row.revision + 1, version=row.version + 1)
            db.add(revision)
            return _persist(db, revision, 'revised')
        for key, value in data.items():
            setattr(row, key, value)
        row.version += 1
        return _persist(db, row, 'updated')


def deactivate(db, kind, row_id, version):
    row = _locked(db, MODELS[kind], row_id, version, deactivating=True)
    if row.active:
        row.active = False
        if isinstance(row, (QualityStandard, WorkStandard)):
            row.deactivated_at = datetime.now(SEOUL)
        row.version += 1
        action = 'draft_discarded' if isinstance(row, WorkStandard) and row.status == 'draft' else 'deactivated'
        return _persist(db, row, action)
    return _response(db, row)


def approve(db, row_id, version):
    row = _locked(db, WorkStandard, row_id, version)
    if row.status != 'draft' or not row.active:
        raise QuoteError('invalid_status', '활성 초안만 승인할 수 있습니다.', 409)
    if row.effective_on is None:
        raise QuoteError('effective_date_required', '승인 전에 적용일을 입력하세요.', 422)
    _document(db, row.document_version_id, required=True)
    row.status = 'approved'
    row.approved_by = actor(db)
    row.approved_at = datetime.now(SEOUL)
    row.version += 1
    return _persist(db, row, 'approved')


def code_options(db, group):
    """신규 업무용 선택 목록. 기존 Code 또는 /api/codes와 독립적이다."""
    rows = db.scalars(select(MasterCode).where(
        MasterCode.group == group, MasterCode.active, ~MasterCode.is_synthetic
    ).order_by(MasterCode.code))
    return [{'code': row.code, 'label': row.label, 'unit': row.unit} for row in rows]
