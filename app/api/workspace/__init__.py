"""사업계획서 화면의 업무 API."""

from fastapi import APIRouter, Depends

from app.api.workspace.agents import router as agents_router
from app.api.workspace.analytics import router as analytics_router
from app.api.workspace.data import router as data_router
from app.api.workspace.fat import equipment_router, router as fat_router
from app.api.workspace.kpi import router as kpi_router
from app.api.workspace.master import router as master_router
from app.api.workspace.policy import require_area_declaration
from app.api.workspace.procurement import router as procurement_router
from app.api.workspace.process import router as process_router
from app.api.workspace.system import router as system_router, ui_router

PREFIX = '/api/workspace'
router = APIRouter(prefix=PREFIX, dependencies=[Depends(require_area_declaration)])
router.include_router(agents_router)
router.include_router(analytics_router)
router.include_router(data_router)
router.include_router(kpi_router)
router.include_router(master_router)
router.include_router(procurement_router)
router.include_router(process_router)
router.include_router(equipment_router)
router.include_router(fat_router)
router.include_router(system_router)
router.include_router(ui_router)
