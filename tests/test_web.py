"""The public React shell must not bypass the authenticated API."""
from fastapi.testclient import TestClient
from app.api.access import get_principal
from app.api.main import app as api
from app.web import app


def test_spa_deep_links_and_api_boundary(client):
    override = api.dependency_overrides.pop(get_principal)
    try:
        web = TestClient(app)
        for path in ['/', '/projects', '/projects/1', '/quotes/1', '/purchases?needed_on=2026-12-19', '/fat', '/users']:
            response = web.get(path)
            assert response.status_code == 200
            assert '<div id="root"></div>' in response.text
            assert response.headers['cache-control'] == 'no-store'
        assert web.get('/api/platform/overview').status_code == 401
        assert web.get('/api/auth/me').status_code == 401
        assert web.get('/api/status').json()['service'] == 'AKOS'
        assert web.get('/api/not-a-route').status_code == 404
        assert web.get('/assets/missing.js').status_code == 404
        assert web.get('/projects', headers={'host': 'evil.test'}).status_code == 400
    finally:
        api.dependency_overrides[get_principal] = override


# Expected public deep links from the business plan, independent of UI_PATHS.
BUSINESS_PLAN_PATHS = [
    '/dashboard/production',
    '/dashboard/quality',
    '/dashboard/equipment',
    '/dashboard/projects',
    '/estimating/similar',
    '/estimating/predictions',
    '/estimating/quotes',
    '/estimating/profitability',
    '/estimating/automation',
    '/procurement/orders',
    '/procurement/materials',
    '/procurement/risks',
    '/procurement/substitutes',
    '/procurement/assistant',
    '/fat/results',
    '/fat/failures',
    '/fat/alarms',
    '/fat/prechecks',
    '/fat/assistant',
    '/process/results',
    '/process/monitoring',
    '/process/conditions',
    '/process/history',
    '/process/analytics',
    '/system/users',
    '/system/logs',
    '/system/notifications',
    '/system/settings',
    '/master/quality',
    '/master/standards',
    '/master/codes',
    '/data/integration',
    '/data/search',
    '/data/visualization',
    '/data/exports',
    '/data/training',
    '/agents/query',
    '/agents/analysis',
    '/agents/decisions',
    '/agents/recommendations',
    '/agents/history',
    '/kpi/productivity',
    '/kpi/quality',
    '/kpi/settings',
]


def test_business_plan_deep_links_serve_uncached_html(client):
    web = TestClient(app)
    for path in BUSINESS_PLAN_PATHS:
        response = web.get(path)
        assert response.status_code == 200, path
        assert response.headers['content-type'].startswith('text/html'), path
        assert '<div id="root"></div>' in response.text, path
        assert response.headers['cache-control'] == 'no-store', path
