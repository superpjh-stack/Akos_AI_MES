"""Preferences stored independently of the legacy quote settings."""

from datetime import UTC, datetime

from sqlalchemy import select, text

from app.api.workspace.policy import actor
from app.db.workspace_models import WorkspaceSettings
from app.services import auth
from app.services.quotes import QuoteError

DEFAULT_VALUES = {
    'equipment_stale_minutes': 5,
    'default_page_size': 25,
    'notification_retention_days': 90,
}


def _values(row):
    return {key: getattr(row, key) for key in DEFAULT_VALUES} if row else DEFAULT_VALUES.copy()


def setting_values(db):
    return _values(db.get(WorkspaceSettings, 1))


def settings_payload(row):
    return dict(values=_values(row), version=row.version if row else 0,
                updated_by=row.updated_by if row else None, updated_at=row.updated_at if row else None)


def save_settings(db, body):
    # Lock covers both the first insert and subsequent version checks.
    db.execute(text('SELECT pg_advisory_xact_lock(7260120506)'))
    row = db.scalar(select(WorkspaceSettings).where(WorkspaceSettings.id == 1).execution_options(populate_existing=True))
    before = settings_payload(row)
    if body.version != before['version']:
        raise QuoteError('version_conflict', '다른 사용자가 설정을 변경했습니다. 다시 조회하세요.', 409)
    values = before['values'] | body.values.model_dump(exclude_unset=True)
    if row is None:
        row = WorkspaceSettings(id=1)
        db.add(row)
    for key, value in values.items():
        setattr(row, key, value)
    row.version = before['version'] + 1
    row.updated_by = actor(db)
    row.updated_at = datetime.now(UTC)
    auth.log(db, row.updated_by, 'system.settings_changed', 'workspace',
             details=dict(before=before['values'], after=values,
                          previous_version=before['version'], version=row.version))
    return settings_payload(row)
