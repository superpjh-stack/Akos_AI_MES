"""Production workbench: period activity and an independently dated backlog."""
from datetime import date, datetime
from typing import Literal
from pydantic import BaseModel, Field
from app.api.workspace.analytics_contracts import ProductionFilters, WorkGroup
from app.api.workspace.contracts import Page


class WorkbenchFilters(ProductionFilters):
    task_status: Literal['open', 'overdue', 'due', 'all'] = 'open'
    result_page: int = Field(1, ge=1)
    task_id: int | None = Field(None, gt=0)


class Task(BaseModel):
    id: int
    project_id: int
    project_code: str
    project_name: str
    process_code: str
    operator: str | None
    equipment_code: str | None
    part_code: str | None
    due_on: date
    planned_quantity: float
    planned_hours: float
    completed: float
    remaining: float
    unit: str
    status: Literal['overdue', 'due', 'upcoming', 'complete']
    late_days: int
    is_synthetic: bool


class Activity(BaseModel):
    id: int
    project_id: int
    project_code: str
    project_name: str
    plan_id: int | None
    process_code: str
    quantity: float
    unit: str
    hours: float
    ended_at: datetime
    lot: str | None
    is_synthetic: bool


class NamedGroup(WorkGroup):
    project_code: str
    project_name: str


class Summary(BaseModel):
    overdue: int
    due: int
    open: int
    recorded_results: int
    actual_hours: float | None
    registered_plans: int
    registered_results: int


class Workbench(BaseModel):
    as_of: datetime
    cutoff: date
    filters: WorkbenchFilters
    summary: Summary
    tasks: Page[Task]
    activity: Page[Activity]
    groups: list[NamedGroup]
    process_choices: list[str]
    selected_task: Task | None
    linked_activity: list[Activity]
    linked_total: int
