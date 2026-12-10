import re
from datetime import timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app import web
from app.db.models import AuthSession
from app.services import auth
from tests.test_access import account, secure, token


NAVIGATION = Path(__file__).resolve().parents[1] / 'client/src/navigation.ts'
SCREEN_PATHS = re.findall(r'\["[A-Z]\d{2}", "[^"]+", "(/[^"]+)"', NAVIGATION.read_text())
LEGACY_LINKS = [
    '/', '/projects', '/projects/7', '/quotes', '/quotes/7',
    '/purchases', '/fat', '/profitability', '/models', '/users', '/audit',
]


@pytest.fixture
def web_client(monkeypatch, tmp_path):
    # A test build isolates routing from the presence or contents of a local Vite build.
    (tmp_path / 'index.html').write_text('<!doctype html><div id="route-test-shell"></div>')
    monkeypatch.setattr(web, 'DIST', tmp_path)
    client = TestClient(web.app)  # avoid the production database startup lifecycle
    yield client
    client.close()


def test_http_refresh_routes_match_client_navigation():
    assert len(SCREEN_PATHS) == len(set(SCREEN_PATHS)) == 45
    assert web.BUSINESS_PLAN_UI_PATHS == SCREEN_PATHS


@pytest.mark.parametrize('path', SCREEN_PATHS + LEGACY_LINKS)
def test_direct_load_serves_react_with_queries_preserved_in_url(web_client, path):
    response = web_client.get(path, params={'project_id': 7, 'start': '2026-12-01'})
    assert response.status_code == 200
    assert response.url.params['project_id'] == '7'
    assert response.url.params['start'] == '2026-12-01'
    assert response.headers['content-type'].startswith('text/html')
    assert response.headers['cache-control'] == 'no-store'
    assert response.headers['x-content-type-options'] == 'nosniff'
    assert '<div id="route-test-shell"></div>' in response.text


@pytest.mark.parametrize('path', ['/dashboard/unknown', '/quotes/no-id', '/api/workspace/unknown'])
def test_unknown_paths_do_not_return_the_spa(web_client, path):
    response = web_client.get(path)
    assert response.status_code == 404
    assert response.headers['content-type'].startswith('application/json')
    assert 'route-test-shell' not in response.text


@pytest.fixture
def viewer(secure, db):
    account(db, 'route-viewer')
    return token(secure, 'route-viewer')


@pytest.mark.parametrize('method,path', [
    ('GET', '/api/users'),
    ('GET', '/api/workspace/system/logs'),
    ('GET', '/api/workspace/system/notifications'),
    ('PUT', '/api/workspace/system/settings'),
    ('GET', '/api/quotes'),
    ('GET', '/api/workspace/data/training'),
    ('GET', '/api/workspace/kpi/definitions'),
])
def test_mounted_api_enforces_roles_even_if_ui_shell_is_public(web_client, viewer, method, path):
    response = web_client.request(method, path, headers=viewer)
    assert response.status_code == 403, response.text
    assert response.json()['error']['code'] == 'forbidden'


def test_mounted_business_api_rejects_expired_session(web_client, viewer, db):
    path = '/api/workspace/analytics/production'
    assert web_client.get(path, headers=viewer).status_code == 200
    raw_token = viewer['Authorization'].removeprefix('Bearer ')
    session = db.scalar(select(AuthSession).where(AuthSession.token_hash == auth.token_hash(raw_token)))
    session.expires_at = auth.utcnow() - timedelta(seconds=1)
    db.flush()

    response = web_client.get(path, headers=viewer)
    assert response.status_code == 401, response.text
    assert response.json()['error']['code'] == 'authentication_required'
