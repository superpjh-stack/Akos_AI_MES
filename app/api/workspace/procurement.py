from typing import Annotated, Literal

from fastapi import APIRouter, Query
from sqlalchemy.orm import Session

from app.api.access import DB
from app.api.workspace.policy import area_access
from app.api.workspace.procurement_contracts import MaterialHistoryFilters, OrderEdit, ProcurementFilters, Proposal, ProposalEdit, Review, Version
from app.services.workspace import procurement, procurement_queries as queries

router = APIRouter(prefix='/procurement', dependencies=[area_access('purchase')], tags=['구매조달'])
QueryFilters = Annotated[ProcurementFilters, Query()]


@router.get('/orders')
def orders(filters: QueryFilters, db: Session = DB):
    return queries.order_rows(db, filters)


@router.put('/orders/{row_id}')
def edit_order(row_id: int, body: OrderEdit, db: Session = DB):
    return procurement.change_order(db, row_id, body)


@router.post('/orders/{row_id}/cancel')
def cancel_order(row_id: int, body: Version, db: Session = DB):
    return procurement.change_order(db, row_id, body, cancel=True)


@router.get('/material-history')
def material_history(filters: Annotated[MaterialHistoryFilters, Query()], db: Session = DB):
    return queries.material_history(db, filters)


@router.get('/risks')
def risks(filters: QueryFilters, db: Session = DB):
    return queries.order_rows(db, filters, risks=True)


@router.get('/references/{kind}')
def references(kind: Literal['projects', 'items', 'documents'], filters: QueryFilters, db: Session = DB):
    return queries.references(db, filters, kind)


@router.get('/substitutes')
def substitutes(filters: QueryFilters, db: Session = DB):
    return queries.substitutes(db, filters)


@router.post('/substitutes', status_code=201)
def propose(body: Proposal, db: Session = DB):
    return procurement.propose(db, body)


@router.put('/substitutes/{row_id}')
def update(row_id: int, body: Review | ProposalEdit, db: Session = DB):
    if isinstance(body, ProposalEdit):
        return procurement.propose(db, body, row_id)
    return procurement.review(db, row_id, body)
