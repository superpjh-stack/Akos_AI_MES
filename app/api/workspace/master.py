"""기준정보 목록과 관리자 편집 API."""

from typing import Annotated, Literal

from fastapi import APIRouter, Query
from sqlalchemy.orm import Session

from app.api.access import DB
from app.api.workspace.master_contracts import (
    MasterCodeInput, MasterCodeUpdate, MasterFilters, QualityInput, QualityUpdate,
    StandardInput, StandardUpdate, VersionCheck,
)
from app.api.workspace.policy import area_access
from app.db.workspace_models import MasterCode, QualityStandard, WorkStandard
from app.services.workspace import master

router = APIRouter(prefix='/master', dependencies=[area_access('master')], tags=['기준정보'])
MasterKind = Literal['codes', 'quality', 'standards']


@router.get('/codes/options')
def code_options(group: Annotated[str, Query(min_length=1, max_length=80)], db: Session = DB):
    return master.code_options(db, group)


@router.get('/{kind}')
def list_master(kind: MasterKind, filters: Annotated[MasterFilters, Query()], db: Session = DB):
    return master.list_rows(db, kind, filters)


@router.post('/codes', status_code=201)
def create_code(payload: MasterCodeInput, db: Session = DB):
    return master.create(db, MasterCode, payload)


@router.put('/codes/{row_id}')
def update_code(row_id: int, payload: MasterCodeUpdate, db: Session = DB):
    return master.update(db, MasterCode, row_id, payload)


@router.post('/quality', status_code=201)
def create_quality(payload: QualityInput, db: Session = DB):
    return master.create(db, QualityStandard, payload)


@router.put('/quality/{row_id}')
def update_quality(row_id: int, payload: QualityUpdate, db: Session = DB):
    return master.update(db, QualityStandard, row_id, payload)


@router.post('/standards', status_code=201)
def create_standard(payload: StandardInput, db: Session = DB):
    return master.create(db, WorkStandard, payload)


@router.put('/standards/{row_id}')
def update_standard(row_id: int, payload: StandardUpdate, db: Session = DB):
    return master.update(db, WorkStandard, row_id, payload)


@router.post('/standards/{row_id}/approve')
def approve_standard(row_id: int, payload: VersionCheck, db: Session = DB):
    return master.approve(db, row_id, payload.version)


@router.post('/{kind}/{row_id}/deactivate')
def deactivate(kind: MasterKind, row_id: int, payload: VersionCheck, db: Session = DB):
    return master.deactivate(db, kind, row_id, payload.version)
