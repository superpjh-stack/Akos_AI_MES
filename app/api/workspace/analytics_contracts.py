from datetime import date, datetime
from typing import Annotated, Generic, Literal, TypeVar

from pydantic import BaseModel, Field, StringConstraints

from app.api.workspace.contracts import Analysis, Evidence, Filters, Page
from app.api.workspace.fat_contracts import FailedTest, FailureAnalysis, FatFilters, State
from app.api.workspace.process_contracts import ProcessFilters

T = TypeVar('T')


class ReportFilters(Filters):
    sort: Literal['date'] = 'date'


Code = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150, pattern=r'^[^\x00]*$')]
DeliveryRisk = Literal['overdue', 'on_time', 'unknown']


class ProductionFilters(ReportFilters):
    process_code: Code | None = None


class QualityFilters(ReportFilters):
    item_code: Code | None = None


class ProjectFilters(ReportFilters):
    customer: Code | None = None
    status: Literal['quote', 'active', 'done'] | None = None
    risk: DeliveryRisk | None = None


class EquipmentFilters(ProductionFilters):
    equipment_code: Code | None = None
    state: State | None = None
    equipment_page: int = Field(1, ge=1)


class Report(Analysis, Generic[T]):
    evidence_total: int
    synthetic_count: int
    rows: Page[T]


class WorkGroup(BaseModel):
    project_id: int
    process_code: str
    unit: str
    planned: float | None
    completed: float | None
    actual_hours: float | None
    progress_percent: float | None
    delayed_plans: int
    synthetic_count: int


class WorkSource(BaseModel):
    id: int
    project_id: int
    process_code: str
    unit: str
    is_synthetic: bool
    kind: Literal['plan', 'result', 'prior_result']
    day: date
    planned: float | None
    completed: float | None
    linked_completed: float | None
    actual_hours: float | None
    delayed: bool | None


class ProductionReport(Report[WorkSource]):
    filters: ProductionFilters
    groups: list[WorkGroup]


class Outcome(BaseModel):
    root_id: int
    id: int
    project_id: int
    first_day: date
    tested_on: date
    item_code: str
    first_result: str
    final_result: str
    retests: int
    is_synthetic: bool


class QualityReport(Report[Outcome]):
    filters: QualityFilters


class Observation(BaseModel):
    id: int
    project_id: int
    equipment_code: str
    process_code: str | None
    state: State
    observed_at: datetime
    source: str
    recorded_by: str
    work_hours: float | None
    is_synthetic: bool


class Device(BaseModel):
    project_count: int
    equipment_code: str
    project_id: int | None
    observed_at: datetime | None
    id: int | None
    state: State | None
    source: str | None
    is_synthetic: bool
    current_state: State
    stale: bool | None


class EquipmentReport(Report[Observation]):
    filters: EquipmentFilters
    equipment: Page[Device]
    synthetic_equipment: int
    stale_minutes: int


class ProjectOverview(BaseModel):
    id: int
    project_id: int
    project_code: str
    name: str
    customer: str
    risk: DeliveryRisk
    status: str
    is_synthetic: bool
    due_on: date | None
    delivered_date: date | None
    progress: list[WorkGroup]
    chains: int
    final_pass_rate: float | None
    budget_cost: int | None = None
    actual_cost: int | None = None


class ProjectReport(Report[ProjectOverview]):
    filters: ProjectFilters


class FailureReport(Report[FailedTest], FailureAnalysis):
    filters: FatFilters


class ProcessReport(Report[Evidence]):
    filters: ProcessFilters


class ProjectSummary(BaseModel):
    active: int
    done: int
    overdue: int
    unknown: int


class ProjectWorkbench(ProjectReport):
    summary: ProjectSummary
    cutoff: date
