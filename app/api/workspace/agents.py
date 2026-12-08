from typing import Annotated

from fastapi import APIRouter, Query, Request
from sqlalchemy.orm import Session

from app.api.access import DB
from app.api.workspace.contracts import Filters
from app.api.workspace.agent_contracts import Ask, ChoiceFilters, DecisionFilters, EvidenceFilters, Handle, HistoryFilters, RecFilters, Review
from app.api.workspace.policy import area_access
from app.api.workspace.system import effective_page_size
from app.services.workspace import agent_evidence, agents, agent_recommendations as inbox

router = APIRouter(prefix='/agents', tags=['workspace-agents'])
questions = [area_access('questions')]
decisions = [area_access('decisions')]
recommendations = [area_access('recommendations')]


@router.post('/questions', dependencies=questions, status_code=201)
def ask(body: Ask, db: Session = DB):
    return agents.ask(db, body)


@router.get('/questions', dependencies=questions)
def history(request: Request, filters: Annotated[HistoryFilters, Query()], db: Session = DB):
    return agents.questions(db, effective_page_size(db, request, filters))


@router.get('/questions/{record_id}', dependencies=questions)
def question(record_id: int, request: Request, filters: Annotated[Filters, Query()], db: Session = DB):
    filters = effective_page_size(db, request, filters)
    row = agents.one_question(db, record_id, filters.include_synthetic)
    return agents.question_data(db, row, filters.include_synthetic, filters.page, filters.page_size)


@router.post('/questions/{record_id}/requery', dependencies=questions, status_code=201)
def requery(record_id: int, include_synthetic: bool = False, db: Session = DB):
    return agents.requery(db, record_id, include_synthetic)


@router.get('/decisions', dependencies=decisions)
def records(request: Request, filters: Annotated[DecisionFilters, Query()], db: Session = DB):
    return agents.decisions(db, effective_page_size(db, request, filters))


@router.get('/decisions/evidence', dependencies=decisions)
def evidence_choices(request: Request, filters: Annotated[EvidenceFilters, Query()], db: Session = DB):
    return agent_evidence.choices(db, effective_page_size(db, request, filters))


@router.post('/decisions', dependencies=decisions, status_code=201)
def decide(body: Review, db: Session = DB):
    return agents.decide(db, body)


@router.get('/recommendations', dependencies=recommendations)
def recommendations_page(request: Request, filters: Annotated[RecFilters, Query()], db: Session = DB):
    return inbox.recommendations(db, effective_page_size(db, request, filters))


@router.get('/recommendations/{record_id}/assignees', dependencies=recommendations)
def assignees(record_id: int, request: Request, filters: Annotated[ChoiceFilters, Query()], db: Session = DB):
    return inbox.assignees(db, record_id, effective_page_size(db, request, filters))


@router.put('/recommendations/{record_id}', dependencies=recommendations)
def handle(record_id: int, body: Handle, include_synthetic: bool = False, db: Session = DB):
    return inbox.handle(db, record_id, body, include_synthetic)
