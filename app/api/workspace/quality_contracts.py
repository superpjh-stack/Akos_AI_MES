"""Quality workbench contracts; report denominators stay independent of queue tabs."""
from datetime import date
from typing import Literal
from pydantic import BaseModel
from app.api.workspace.analytics_contracts import QualityFilters, Outcome, Report


class QualityWorkbenchFilters(QualityFilters):
    result: Literal['FAIL', 'PASS', 'all'] = 'FAIL'


class Trial(BaseModel):
    id: int
    project_id: int
    project_code: str
    item_code: str
    standard: str
    product_code: str | None
    tested_on: date
    result: Literal['PASS', 'FAIL']
    issue: str
    action: str
    recorded_by: str
    previous_id: int | None
    retest_count: int
    is_latest: bool
    is_synthetic: bool


class QualityTask(Outcome):
    project_name: str
    project_code: str
    issue: str
    action: str
    history: list[Trial]


class QualitySummary(BaseModel):
    total: int
    failed: int
    passed: int


class QualityWorkbench(Report[QualityTask]):
    filters: QualityWorkbenchFilters
    summary: QualitySummary
    cutoff: date
