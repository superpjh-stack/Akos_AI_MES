"""FAT 업무와 공정 관측은 각 영역의 쓰기 권한을 적용한다."""
from typing import Annotated, Literal

from fastapi import APIRouter, File, Form, Query, UploadFile
from sqlalchemy.orm import Session

from app.api.access import DB
from app.api.workspace.contracts import Page
from app.api.workspace.fat_contracts import (
    AlarmIn, AlarmOut, AlarmPage, Candidate, CheckPage, CheckIn, CheckOut, CheckUpdate, Choice, FailureAnalysis, FatFilters,
    ObservationIn, ObservationOut, ObservationPage,
)
from app.api.workspace.policy import area_access, require_project
from app.db.workspace_models import AlarmEvent, EquipmentObservation
from app.services.quotes import QuoteError
from app.services.workspace import fat, fat_analysis, fat_checks, fat_import

equipment_router = APIRouter(prefix='/equipment', dependencies=[area_access('process')], tags=['equipment'])
router = APIRouter(prefix='/fat', dependencies=[area_access('fat')], tags=['fat'])
QueryFilters = Annotated[FatFilters, Query()]


@equipment_router.get('/observations', response_model=ObservationPage)
def observations(filters: QueryFilters, db: Session = DB):
    return fat.event_list(db, filters, EquipmentObservation)


@equipment_router.post('/observations', status_code=201, response_model=ObservationOut)
def add_observation(body: ObservationIn, db: Session = DB):
    return fat.add_event(db, body, EquipmentObservation)


@router.get('/references/{kind}', response_model=Page[Choice])
@equipment_router.get('/references/{kind}', response_model=Page[Choice])
def choices(kind: Literal['projects', 'equipment'], filters: QueryFilters, db: Session = DB):
    return fat.references(db, filters, kind)


@router.get('/alarms', response_model=AlarmPage)
def alarms(filters: QueryFilters, db: Session = DB):
    return fat.event_list(db, filters, AlarmEvent)


@router.post('/alarms', status_code=201, response_model=AlarmOut)
def add_alarm(body: AlarmIn, db: Session = DB):
    return fat.add_event(db, body, AlarmEvent)


@router.post('/alarms/import', status_code=201)
def import_alarms(project_id: Annotated[int, Form(gt=0)], file: Annotated[UploadFile, File()], db: Session = DB):
    require_project(db, project_id)
    content = file.file.read(fat_import.MAX_BYTES + 1)
    if len(content) > fat_import.MAX_BYTES:
        raise QuoteError('file_too_large', '5MB 이하의 CSV 파일을 업로드하세요.', 413)
    return fat_import.import_alarms(db, project_id, content)


@router.get('/failures', response_model=FailureAnalysis)
def failures(filters: QueryFilters, db: Session = DB):
    return fat_analysis.failure_analysis(db, filters)


@router.get('/prechecks/candidates', response_model=Page[Candidate])
def candidates(filters: QueryFilters, db: Session = DB):
    return fat_checks.list_checks(db, filters, candidates=True)


@router.get('/prechecks', response_model=CheckPage)
def prechecks(filters: QueryFilters, db: Session = DB):
    return fat_checks.list_checks(db, filters, candidates=False)


@router.post('/prechecks', status_code=201, response_model=CheckOut)
def add_check(body: CheckIn, db: Session = DB):
    return fat_checks.save(db, body)


@router.put('/prechecks/{row_id}', response_model=CheckOut)
def edit_check(row_id: int, body: CheckUpdate, db: Session = DB):
    return fat_checks.update(db, row_id, body)
