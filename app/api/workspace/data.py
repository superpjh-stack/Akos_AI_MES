"""업무 자료·집계·파일 조회와 관리자 학습 데이터 검토."""

from typing import Annotated

from fastapi import APIRouter, Query, Request, Response
from sqlalchemy.orm import Session

from app.api.access import DB
from app.api.workspace.contracts import Page
from app.api.workspace.data_contracts import (
    AreaFilters,
    DataFilters,
    ExportInput,
    Preview,
    SearchFilters,
    SearchHit,
    Series,
    SeriesFilters,
    SourceProject, SourcePage, DocumentQueueItem, DocumentQueueFilters,
    TrainingFilters,
    TrainingPage,
)
from app.api.workspace.policy import area_access
from app.api.workspace.system import effective_page_size
from app.services.workspace import data, data_search

router = APIRouter(prefix='/data', tags=['workspace-data'])


@router.get('/search', dependencies=[area_access('data')], response_model=Page[SearchHit])
def search(f: Annotated[SearchFilters, Query()], request: Request, db: Session = DB):
    return data_search.search(db, effective_page_size(db, request, f))


@router.get('/preview', dependencies=[area_access('data')], response_model=Preview)
def preview(f: Annotated[AreaFilters, Query()], request: Request, db: Session = DB):
    return data.preview(db, effective_page_size(db, request, f))


@router.get('/series', dependencies=[area_access('data')], response_model=Series)
def series(f: Annotated[SeriesFilters, Query()], request: Request, db: Session = DB):
    return data.series(db, effective_page_size(db, request, f))


@router.post('/exports', dependencies=[area_access('data-export')])
def export(body: ExportInput, db: Session = DB):
    mime = (
        'text/csv; charset=utf-8'
        if body.format == 'csv'
        else 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
    return Response(
        data.export_file(db, body),
        media_type=mime,
        headers={
            'Content-Disposition': f'attachment; filename="acos-{body.area}.{body.format}"',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
        },
    )


@router.get('/training', dependencies=[area_access('training')], response_model=TrainingPage)
def training(f: Annotated[TrainingFilters, Query()], request: Request, db: Session = DB):
    return data.training(db, effective_page_size(db, request, f))


@router.get('/sources', dependencies=[area_access('data')], response_model=SourcePage)
def sources(f: Annotated[DataFilters, Query()], request: Request, db: Session = DB):
    return data.sources(db, effective_page_size(db, request, f))


@router.get('/document-queue', dependencies=[area_access('data')], response_model=Page[DocumentQueueItem])
def document_queue(f: Annotated[DocumentQueueFilters, Query()], request: Request, db: Session = DB):
    return data.document_queue(db, effective_page_size(db, request, f))


@router.get('/demo-projects', dependencies=[area_access('data')])
def demo_projects(db: Session = DB):
    return data_search.demo_projects(db)
