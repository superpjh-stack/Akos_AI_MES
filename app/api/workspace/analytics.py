"""Dashboard aggregates and shared domain analysis entry points."""
from typing import Annotated

from fastapi import APIRouter, Query
from sqlalchemy.orm import Session

from app.api.access import DB
from app.api.workspace.analytics_contracts import (
    EquipmentFilters, EquipmentReport, FailureReport, ProcessReport, ProductionFilters, ProductionReport,
    ProjectFilters, ProjectReport, ProjectWorkbench, QualityFilters, QualityReport,
)
from app.api.workspace.fat_contracts import FatFilters
from app.api.workspace.policy import area_access
from app.api.workspace.process_contracts import ProcessFilters
from app.services.workspace import metrics
from app.api.workspace.production_contracts import Workbench, WorkbenchFilters
from app.services.workspace.production import workbench

from app.api.workspace.quality_contracts import QualityWorkbench, QualityWorkbenchFilters
from app.services.workspace import quality as quality_service

from app.api.workspace.equipment_contracts import EquipmentWorkbench
from app.services.workspace import equipment as equipment_service

router = APIRouter(prefix='/analytics', tags=['workspace-analytics'])


@router.get('/production/workbench', dependencies=[area_access('dashboard')], response_model=Workbench)
def production_workbench(filters: Annotated[WorkbenchFilters, Query()], db: Session = DB):
    return workbench(db, filters)


@router.get('/production', dependencies=[area_access('dashboard')], response_model=ProductionReport)
def production(filters: Annotated[ProductionFilters, Query()], db: Session = DB):
    return metrics.production(db, filters)


@router.get('/quality', dependencies=[area_access('dashboard')], response_model=QualityReport)
def quality(filters: Annotated[QualityFilters, Query()], db: Session = DB):
    return metrics.quality(db, filters, item_code=filters.item_code)


@router.get('/equipment', dependencies=[area_access('dashboard')], response_model=EquipmentReport)
def equipment(filters: Annotated[EquipmentFilters, Query()], db: Session = DB):
    return metrics.equipment(db, filters)


@router.get('/projects', dependencies=[area_access('projects')], response_model=ProjectReport,
            response_model_exclude_unset=True)
def projects(filters: Annotated[ProjectFilters, Query()], db: Session = DB):
    return metrics.projects(db, filters)


@router.get('/failures', dependencies=[area_access('fat')], response_model=FailureReport)
def failures(filters: Annotated[FatFilters, Query()], db: Session = DB):
    return metrics.failures(db, filters)


@router.get('/process', dependencies=[area_access('process')], response_model=ProcessReport)
def process(filters: Annotated[ProcessFilters, Query()], db: Session = DB):
    return metrics.process(db, filters)


@router.get('/quality/workbench', dependencies=[area_access('dashboard')], response_model=QualityWorkbench)
def quality_workbench(filters: Annotated[QualityWorkbenchFilters, Query()], db: Session = DB):
    return quality_service.workbench(db, filters)


@router.get('/equipment/workbench', dependencies=[area_access('dashboard')], response_model=EquipmentWorkbench)
def equipment_workbench(filters: Annotated[EquipmentFilters, Query()], db: Session = DB):
    return equipment_service.workbench(db, filters)


@router.get('/projects/workbench', dependencies=[area_access('projects')], response_model=ProjectWorkbench,
            response_model_exclude_unset=True)
def project_workbench(filters: Annotated[ProjectFilters, Query()], db: Session = DB):
    return metrics.projects(db, filters, workbench=True)
