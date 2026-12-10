"""React workspace and existing API, served from one origin without changing API authorization."""
from pathlib import Path

from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.responses import FileResponse, JSONResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from app import config
from app.api.main import app as api, _lifespan

DIST = Path(__file__).resolve().parents[1] / 'client' / 'dist'


async def index(request):
    if not (DIST / 'index.html').is_file():
        return JSONResponse({'error': 'React build missing. Run npm ci && npm run build in client.'}, status_code=503)
    return FileResponse(DIST / 'index.html', headers={'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'})


# Explicit UI paths: unknown API routes never fall back to an HTML page.
LEGACY_UI_PATHS = [
    '/',
    '/projects',
    '/projects/{id:int}',
    '/quotes',
    '/quotes/{id:int}',
    '/purchases',
    '/fat',
    '/profitability',
    '/models',
    '/users',
    '/audit',
]
# Keep the refresh routes in the order defined by client/src/navigation.ts.
BUSINESS_PLAN_UI_PATHS = [
    '/summary',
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
UI_PATHS = [*LEGACY_UI_PATHS, *BUSINESS_PLAN_UI_PATHS]

app = Starlette(
    lifespan=_lifespan,
    middleware=[Middleware(TrustedHostMiddleware, allowed_hosts=config.ALLOWED_HOSTS)],
    routes=[*[Route(path, index) for path in UI_PATHS],
            Mount('/assets', app=StaticFiles(directory=DIST / 'assets', check_dir=False)),
            Mount('/', app=api)],
)
