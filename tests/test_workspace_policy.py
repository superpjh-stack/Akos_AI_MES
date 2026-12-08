from copy import copy
from typing import Annotated

import pytest
from fastapi import APIRouter, Depends, FastAPI, Query
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

from app.api.access import DB, authorize
from app.api.dependencies import get_db
from app.api.main import _quote_error
from app.api.workspace import router as workspace_router
from app.api.workspace.contracts import Filters
from app.api.workspace.policy import actor, area_access, project_scope, require_area
from app.db import workspace_models
from app.db.models import Quote
from app.services.quotes import QuoteError
from tests.test_access import account, secure, setup_projects, token


class ScopedBase(DeclarativeBase):
    pass


class ScopedRow(ScopedBase):
    __tablename__ = 'test_workspace_scoped_row'
    project_id: Mapped[int] = mapped_column(primary_key=True)


@pytest.fixture(params=['', '/factory'], ids=['root', 'prefixed'])
def workspace_client(secure, db, monkeypatch, request):
    ScopedRow.__table__.create(db.connection())
    monkeypatch.setattr(workspace_models, 'PROJECT_SCOPED_MODELS', (ScopedRow,))

    app = FastAPI(dependencies=[Depends(authorize)])
    app.add_exception_handler(QuoteError, _quote_error)
    app.dependency_overrides[get_db] = lambda: db
    router = copy(workspace_router)
    router.routes = list(workspace_router.routes)

    settings = APIRouter(prefix='/settings', dependencies=[area_access('system')])

    @settings.get('')
    @settings.put('')
    def system_settings():
        return {}

    @router.get('/cost', dependencies=[area_access('quotes')])
    def cost(db: Session = DB):
        stmt = select(func.count(Quote.id)).where(project_scope(db, Quote.project_id))
        return db.scalar(stmt)

    @router.get('/projects/{project_id}', dependencies=[area_access('projects')])
    def project(project_id: int):
        return project_id

    @router.get('/projects', dependencies=[area_access('projects')])
    def projects(db: Session = DB):
        return list(db.scalars(select(ScopedRow.project_id)))

    @router.get('/filters', dependencies=[area_access('projects')])
    def filters(filters: Annotated[Filters, Query()]):
        return filters

    @router.post('/questions', dependencies=[area_access('questions')])
    def question(_body: dict, db: Session = DB):
        return {'actor': actor(db)}

    @router.get('/unregistered')
    def unregistered():
        return {}

    @router.get('/unknown', dependencies=[area_access('unknown')])
    def unknown():
        return {}

    domain = APIRouter(prefix='/domain')

    @domain.get('/unregistered')
    def domain_unregistered():
        return {}

    router.include_router(domain)
    router.include_router(settings)
    app.include_router(router)
    with TestClient(app, base_url=f'http://testserver{request.param}', root_path=request.param) as client:
        yield client


def test_workspace_requires_authentication_and_denies_viewer_settings_write(secure, db, workspace_client):
    account(db, 'viewer-user')
    assert workspace_client.get('/api/workspace/projects').status_code == 401
    account(db, 'admin-test', 'admin')
    viewer = token(secure, 'viewer-user')
    admin = token(secure, 'admin-test')
    for method in ('GET', 'PUT'):
        assert workspace_client.request(method, '/api/workspace/settings', headers=viewer).status_code == 403
        assert workspace_client.request(method, '/api/workspace/settings', headers=admin).status_code == 200


def test_quote_aggregates_require_estimate_roles_and_follow_project_scope(secure, db, workspace_client):
    ((visible, _), _), admin = setup_projects(secure, db)
    account(db, 'buyer-user', 'buyer', [visible])
    account(db, 'estimate-user', 'estimator', [visible])
    url = '/api/workspace/cost'
    assert workspace_client.get(url, headers=token(secure, 'buyer-user')).status_code == 403
    assert workspace_client.get(url, headers=token(secure, 'estimate-user')).json() == 1
    assert workspace_client.get(url, headers=admin).json() == 2


def test_workspace_project_ids_and_lists_are_scoped(secure, db, workspace_client):
    ((visible, _), (private, _)), _ = setup_projects(secure, db)
    db.add_all([ScopedRow(project_id=visible), ScopedRow(project_id=private)])
    db.flush()
    account(db, 'viewer-user', projects=[visible])
    headers = token(secure, 'viewer-user')
    assert workspace_client.get(f'/api/workspace/projects/{private}', headers=headers).status_code == 403
    assert workspace_client.get(f'/api/workspace/projects/{visible}', headers=headers).json() == visible
    assert workspace_client.get('/api/workspace/projects', headers=headers).json() == [visible]


def test_unknown_or_unregistered_workspace_areas_are_denied_to_admin(secure, db, workspace_client):
    account(db, 'admin-test', 'admin')
    headers = token(secure, 'admin-test')
    assert workspace_client.get('/api/workspace/unknown', headers=headers).status_code == 403
    assert workspace_client.get('/api/workspace/unregistered', headers=headers).status_code == 403
    assert workspace_client.get('/api/workspace/domain/unregistered', headers=headers).status_code == 403
    for write in (False, True):
        with pytest.raises(QuoteError) as error:
            require_area(db, 'unknown', write)
        assert error.value.status == 403


def test_workspace_filters_and_actor_are_validated(secure, db, workspace_client):
    account(db, 'viewer-user')
    headers = token(secure, 'viewer-user')
    response = workspace_client.get('/api/workspace/filters', headers=headers)
    assert response.json() == {
        'project_id': None, 'start': None, 'end': None, 'include_synthetic': False,
        'page': 1, 'page_size': 25,
    }
    for params in ({'start': '2026-12-02', 'end': '2026-12-01'}, {'page_size': 101}):
        assert workspace_client.get('/api/workspace/filters', params=params, headers=headers).status_code == 422
    response = workspace_client.post('/api/workspace/questions', json={'actor': 'forged-admin'}, headers=headers)
    assert response.json() == {'actor': 'viewer-user (viewer-user)'}
