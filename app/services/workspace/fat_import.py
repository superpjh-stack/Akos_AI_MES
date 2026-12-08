"""Validate a complete UTF-8 alarm CSV before adding any rows."""
import csv
import io

from pydantic import ValidationError
from sqlalchemy import select

from app.api.workspace.fat_contracts import AlarmData
from app.api.workspace.policy import actor
from app.db.workspace_models import AlarmEvent
from app.services.operations import audit, project
from app.services.quotes import QuoteError
from app.services.workspace.fat import valid_equipment

MAX_BYTES = 5 * 1024 * 1024
MAX_ROWS = 10_000
REQUIRED = {'equipment_code', 'code', 'severity', 'event_key', 'occurred_at'}
OPTIONAL = {'cleared_at', 'message', 'source', 'project_id'}


def _parse(content, project_id):
    try:
        stream = io.StringIO(content.decode('utf-8-sig'), newline='')
    except UnicodeDecodeError as error:
        raise QuoteError('invalid_encoding', 'UTF-8 CSV 파일을 업로드하세요.', 422) from error
    reader = csv.reader(stream, strict=True)
    errors, entries = [], []
    try:
        fields = next(reader, [])
        if (not REQUIRED.issubset(fields) or len(set(fields)) != len(fields)
                or set(fields) - REQUIRED - OPTIONAL):
            raise QuoteError('invalid_header', '1행: 열 이름을 확인하세요. 필수 열: ' + ', '.join(sorted(REQUIRED)), 422)
        for count, values in enumerate(reader, 1):
            line = reader.line_num
            if count > MAX_ROWS:
                raise QuoteError('too_many_rows', '10,000행 이내로 나누어 업로드하세요.', 422)
            if len(values) != len(fields):
                errors.append(f'{line}행: 열 수가 헤더와 다릅니다.')
                continue
            data = dict(zip(fields, values))
            if data.pop('source', 'csv') != 'csv' or data.pop('project_id', str(project_id)) != str(project_id):
                errors.append(f'{line}행: CSV 출처 또는 프로젝트가 일치하지 않습니다.')
                continue
            if not data.get('cleared_at'):
                data['cleared_at'] = None
            try:
                entries.append((line, AlarmData(project_id=project_id, **data)))
            except ValidationError as error:
                issues = [f"{'.'.join(map(str, e['loc']))} {e['msg']}".strip() for e in error.errors()]
                errors.append(f"{line}행: {', '.join(issues)}")
    except csv.Error as error:
        errors.append(f'{reader.line_num}행: CSV 형식 오류 ({error})')
    if not entries and not errors:
        raise QuoteError('empty_csv', '적재할 행이 없습니다.', 422)
    return entries, errors


def import_alarms(db, project_id, content):
    p = project(db, project_id, lock=True)
    entries, errors = _parse(content, project_id)
    known = valid_equipment(db, p, {e.equipment_code for _, e in entries})
    keys = {e.event_key for _, e in entries}
    seen = set(db.scalars(select(AlarmEvent.event_key).where(
        AlarmEvent.project_id == p.id, AlarmEvent.source == 'csv', AlarmEvent.event_key.in_(keys),
    )))
    duplicates = []
    for line, entry in entries:
        if entry.event_key in seen:
            duplicates.append(f'{line}행: 중복 이벤트 키 {entry.event_key}')
        seen.add(entry.event_key)
        if entry.equipment_code not in known:
            errors.append(f'{line}행: 이 프로젝트에서 참조할 수 없는 설비 코드입니다.')
    if errors or duplicates:
        raise QuoteError('invalid_alarm_csv', '\n'.join(errors + duplicates), 422 if errors else 409)
    who = actor(db)
    db.add_all([AlarmEvent(**entry.model_dump(), recorded_by=who, source='csv', is_synthetic=p.is_synthetic)
                for _, entry in entries])
    audit(db, p.id, who, 'alarm_event.imported', p.id, {'rows': len(entries)})
    return {'imported': len(entries)}
