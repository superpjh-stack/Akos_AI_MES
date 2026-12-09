"""관리자 전용 로그·알림·설정과 인증 사용자용 화면 기본값."""

from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from sqlalchemy.orm import Session

from app.api.access import DB
from app.api.auth import Role
from app.api.workspace.contracts import Filters, Page
from app.api.workspace.fat_contracts import FatFilters
from app.api.workspace.policy import area_access
from app.db.workspace_models import WorkspaceSettings
from app.services.quotes import QuoteError
from app.services.workspace import fat, settings, system

router = APIRouter(prefix='/system', dependencies=[area_access('system')], tags=['workspace-system'])
ui_router = APIRouter(dependencies=[area_access('ui-preferences')], tags=['workspace-preferences'])
RuleKind = Literal['purchase_delays', 'fat_failures', 'equipment_stale']
Channel = Literal['in_app', 'external_unconnected']
LogTerm = Annotated[str, Field(max_length=150, pattern=r'^[^\x00]*$')]


class StrictInput(BaseModel):
    model_config = ConfigDict(extra='forbid')


class SettingsValues(StrictInput):
    equipment_stale_minutes: Annotated[int, Field(strict=True, ge=1, le=1440)] | None = None
    default_page_size: Literal[10, 25, 50, 100] | None = None
    notification_retention_days: Annotated[int, Field(strict=True, ge=1, le=365)] | None = None

    @model_validator(mode='after')
    def require_values(self):
        values = self.model_dump(exclude_unset=True)
        if not values or any(value is None for value in values.values()):
            raise ValueError('설정값을 입력하세요.')
        return self


class SettingsUpdate(StrictInput):
    values: SettingsValues
    version: Annotated[int, Field(strict=True, ge=0)]


class NotificationInput(StrictInput):
    kind: RuleKind
    threshold: Annotated[int, Field(strict=True, ge=1, le=2_147_483_647)]
    project_id: Annotated[int, Field(strict=True, ge=1, le=2_147_483_647)] | None
    recipient_role: Role
    channel: Channel
    enabled: bool


class NotificationUpdate(NotificationInput):
    version: Annotated[int, Field(strict=True, ge=1)]


class NotificationOut(NotificationUpdate):
    project_label: str | None = None
    id: int
    is_synthetic: bool
    updated_by: str
    updated_at: datetime


class RuleFilters(Filters):
    kind: RuleKind | None = None
    enabled: bool | None = None
    scope: Literal['all', 'global'] = 'all'


class LogFilters(Filters):
    kind: Literal['security', 'operation'] = 'security'
    actor: LogTerm | None = None
    action: LogTerm | None = None
    target: LogTerm | None = None


def effective_page_size(db, request, filters):
    if 'page_size' not in request.query_params:
        filters.page_size = settings.setting_values(db)['default_page_size']
    return filters


@ui_router.get('/ui-preferences')
def ui_preferences(db: Session = DB):
    return {'default_page_size': settings.setting_values(db)['default_page_size']}


@router.get('/settings')
def read_settings(db: Session = DB):
    return settings.settings_payload(db.get(WorkspaceSettings, 1))


async def sanitized_settings_body(request: Request) -> SettingsUpdate:
    try:
        return SettingsUpdate.model_validate(await request.json())
    except (ValidationError, ValueError):
        # Do not reflect submitted values, even if an unknown key contains a credential.
        raise QuoteError('invalid_settings', '허용된 설정과 범위, 버전을 확인하세요.', 422) from None


@router.put('/settings')
def update_settings(body: Annotated[SettingsUpdate, Depends(sanitized_settings_body)], db: Session = DB):
    return settings.save_settings(db, body)


@router.get('/connections')
def connections(db: Session = DB):
    return system.connections(db)


@router.get('/logs')
def logs(request: Request, filters: Annotated[LogFilters, Query()], db: Session = DB):
    return system.logs(db, effective_page_size(db, request, filters))


@router.get('/notifications', response_model=Page[NotificationOut])
def rules(request: Request, filters: Annotated[RuleFilters, Query()], db: Session = DB):
    return system.rules(db, effective_page_size(db, request, filters))


@router.post('/notifications', response_model=NotificationOut, status_code=201)
def create_rule(body: NotificationInput, db: Session = DB):
    return system.save_rule(db, body)


@router.put('/notifications/{rule_id}', response_model=NotificationOut)
def update_rule(rule_id: int, body: NotificationUpdate, db: Session = DB):
    return system.save_rule(db, body, rule_id)


@router.post('/notifications/preview')
def preview(body: NotificationInput, db: Session = DB):
    return system.preview(db, body)


@router.get('/references/projects')
def projects(request: Request, filters: Annotated[FatFilters, Query()], db: Session = DB):
    return fat.references(db, effective_page_size(db, request, filters), 'projects')
