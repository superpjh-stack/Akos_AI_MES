"""공정 화면 API. 사용자 역할과 요청 트랜잭션을 공유한다."""

from typing import Annotated, Literal

from fastapi import APIRouter, Query
from sqlalchemy.orm import Session

from app.api.access import DB
from app.api.workspace.contracts import Page
from app.api.workspace.policy import area_access
from app.api.workspace.process_contracts import (
    ConditionIn, ConditionOut, ConditionPage, ConditionUpdate, HistoryOut, HistoryPage, PlanIn, PlanOut, PlanUpdate,
    ProcessAnalysis, ProcessFilters, ReceiptOut, ReferenceFilters, ReferenceOut, ResultIn, ResultOut, ResultPage, ResultUpdate, UsageIn, UsageOut, UsageUpdate, VersionIn,
)
from app.services.workspace import process, process_queries, process_references

router = APIRouter(prefix='/process', tags=['workspace-process'], dependencies=[area_access('process')])
QueryFilters = Annotated[ProcessFilters, Query()]


def _register_collection(kind, input_model, update_model, output_model):
    # Bind each resource to its own request/response schema in OpenAPI.
    def list_rows(filters: QueryFilters, db: Session = DB):
        return process_queries.rows(db, kind, filters)

    def create(body: input_model, db: Session = DB):
        return process.save(db, kind, body)

    def update(row_id: int, body: update_model, db: Session = DB):
        return process.save(db, kind, body, row_id)

    def cancel(row_id: int, body: VersionIn, db: Session = DB):
        return process.cancel(db, kind, row_id, body.version)

    path = f'/{kind}'
    router.add_api_route(path, list_rows, methods=['GET'], response_model=ResultPage if kind == 'results' else ConditionPage if kind == 'conditions' else Page[output_model], name=f'list_{kind}')
    router.add_api_route(path, create, methods=['POST'], response_model=output_model,
                         status_code=201, name=f'create_{kind}')
    router.add_api_route(path + '/{row_id}', update, methods=['PUT'], response_model=output_model, name=f'update_{kind}')
    router.add_api_route(path + '/{row_id}/cancel', cancel, methods=['POST'], response_model=output_model,
                         name=f'cancel_{kind}')


_register_collection('plans', PlanIn, PlanUpdate, PlanOut)
_register_collection('results', ResultIn, ResultUpdate, ResultOut)
_register_collection('conditions', ConditionIn, ConditionUpdate, ConditionOut)
_register_collection('material-usages', UsageIn, UsageUpdate, UsageOut)


@router.get('/receipts', response_model=Page[ReceiptOut])
def receipts(filters: QueryFilters, db: Session = DB):
    return process_queries.receipts(db, filters)


@router.get('/history', response_model=HistoryPage)
def history(filters: QueryFilters, db: Session = DB):
    return process_queries.history(db, filters)


@router.get('/analysis', response_model=ProcessAnalysis)
def analysis(filters: QueryFilters, db: Session = DB):
    return process_queries.analysis(db, filters)


@router.get('/references/{kind}', response_model=Page[ReferenceOut])
def references(
    kind: Literal['plans', 'results', 'receipts', 'standards'],
    filters: Annotated[ReferenceFilters, Query()],
    db: Session = DB,
):
    return process_references.references(db, kind, filters)
