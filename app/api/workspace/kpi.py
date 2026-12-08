"""K01–K03. Read-only reports and administrator-maintained indicator definitions."""

from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Path, Query, Request
from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, model_validator
from sqlalchemy.orm import Session

from app.api.access import DB
from app.api.workspace.analytics_contracts import Code, ProductionFilters, QualityFilters as FatItemFilters
from app.api.workspace.policy import area_access
from app.api.workspace.system import effective_page_size
from app.services.workspace import kpi, kpi_targets

router = APIRouter(prefix='/kpi', tags=['workspace-kpi'])
report_access = [area_access('kpi')]
settings_access = [area_access('kpi-settings')]
Id = Annotated[int, Field(gt=0)]


class QualityFilters(FatItemFilters):
    evidence_kind: Literal['fat', 'claims'] = 'fat'


class TargetFilters(ProductionFilters):
    definition_id: Id | None = None


class Input(BaseModel):
    model_config = ConfigDict(extra='forbid')


class Definition(Input):
    key: Code
    name: Code
    formula_key: Code
    unit: Code
    direction: Literal['higher', 'lower']
    active: bool


class UpdateDefinition(Definition):
    version: Id


class TargetValues(Input):
    target: Annotated[FiniteFloat, Field(ge=0)]
    owner: Code
    valid_from: date
    valid_to: date | None = None

    @model_validator(mode='after')
    def ordered(self):
        if self.valid_to and self.valid_to < self.valid_from:
            raise ValueError('종료일은 시작일 이후여야 합니다.')
        return self


class Target(TargetValues):
    definition_id: Id
    process_code: Code | None = None
    project_id: Id | None = None


class ReviseTarget(TargetValues):
    revision: Id


@router.get('/productivity', dependencies=report_access)
def productivity(request: Request, filters: Annotated[ProductionFilters, Query()], db: Session = DB):
    return kpi.productivity(db, effective_page_size(db, request, filters))


@router.get('/quality', dependencies=report_access)
def quality(request: Request, filters: Annotated[QualityFilters, Query()], db: Session = DB):
    return kpi.quality(db, effective_page_size(db, request, filters))


@router.get('/definitions', dependencies=settings_access)
def definitions(db: Session = DB):
    return kpi_targets.definitions(db)


@router.post('/definitions', dependencies=settings_access, status_code=201)
def create_definition(body: Definition, db: Session = DB):
    return kpi_targets.save_definition(db, body)


@router.put('/definitions/{record_id}', dependencies=settings_access)
def edit_definition(record_id: Annotated[int, Path(gt=0)], body: UpdateDefinition, db: Session = DB):
    return kpi_targets.save_definition(db, body, record_id)


@router.get('/targets', dependencies=settings_access)
def targets(request: Request, filters: Annotated[TargetFilters, Query()], db: Session = DB):
    return kpi_targets.targets(db, effective_page_size(db, request, filters))


@router.post('/targets', dependencies=settings_access, status_code=201)
def create_target(body: Target, db: Session = DB):
    return kpi_targets.save_target(db, body)


@router.get('/targets/{record_id}/latest', dependencies=settings_access)
def latest_target(record_id: Annotated[int, Path(gt=0)], db: Session = DB):
    return kpi_targets.latest_target(db, record_id)


@router.put('/targets/{record_id}', dependencies=settings_access)
def revise_target(record_id: Annotated[int, Path(gt=0)], body: ReviseTarget, db: Session = DB):
    return kpi_targets.save_target(db, body, record_id)
