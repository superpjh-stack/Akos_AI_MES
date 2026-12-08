"""공정 계획, 실행, 조건 및 입고 LOT 투입 계약."""

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal, Self

from pydantic import (
    AwareDatetime, BaseModel, ConfigDict, Field, FiniteFloat, StringConstraints, model_validator,
)

from app.api.workspace.contracts import Analysis, Filters, Page

Code = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
Id = Annotated[int, Field(gt=0)]
Quantity = Annotated[Decimal, Field(gt=0, max_digits=14, decimal_places=3)]
Hours = Annotated[Decimal, Field(ge=0, max_digits=14, decimal_places=3)]


class ProcessFilters(Filters):
    record_id: Id | None = None
    plan_id: Id | None = None
    process_code: Code | None = None
    operator: Code | None = None
    equipment_code: Code | None = None
    part_code: Code | None = None
    lot: Code | None = None
    history_kind: Literal['plans', 'results', 'material-usages', 'conditions', 'receipt'] | None = None
    history_change: Literal['changed', 'cancelled'] | None = None
    history_order: Literal['newest', 'oldest'] = 'newest'
    condition_status: Literal['current', 'previous', 'cancelled'] | None = None
    condition_judgment: Literal['outside', 'missing', 'within'] | None = None
    sort: Literal['date', 'created_at'] = 'date'


class Input(BaseModel):
    model_config = ConfigDict(extra='forbid', from_attributes=True)
    project_id: Id


class Assignment(Input):
    process_code: Code
    operator: Code | None = None
    equipment_code: Code | None = None
    part_code: Code | None = None


class PlanIn(Assignment):
    planned_quantity: Quantity
    unit: Code
    planned_hours: Hours
    due_on: date
    approved: bool = False


class ResultIn(Assignment):
    plan_id: Id | None = None
    quantity: Quantity
    unit: Code
    hours: Hours
    started_at: AwareDatetime
    ended_at: AwareDatetime
    is_rework: bool = False
    lot: Code | None = None

    @model_validator(mode='after')
    def chronological(self) -> Self:
        if self.ended_at < self.started_at:
            raise ValueError('작업 종료 시각은 시작 시각 이후여야 합니다.')
        return self


class UsageIn(Input):
    receipt_id: Id
    result_id: Id
    quantity: Quantity
    unit: Code


class ConditionIn(Assignment):
    parameter: Code
    value: FiniteFloat
    unit: Code
    lower: FiniteFloat | None = None
    upper: FiniteFloat | None = None
    applied_on: date
    standard_id: Id

    @model_validator(mode='after')
    def ordered_bounds(self) -> Self:
        if self.lower is not None and self.upper is not None and self.lower > self.upper:
            raise ValueError('하한은 상한보다 클 수 없습니다.')
        return self


class VersionIn(BaseModel):
    model_config = ConfigDict(extra='forbid')
    version: Id


class PlanUpdate(PlanIn, VersionIn):
    pass


class ResultUpdate(ResultIn, VersionIn):
    pass


class UsageUpdate(UsageIn, VersionIn):
    pass


class ConditionUpdate(ConditionIn, VersionIn):
    pass


class Recorded(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    version: int
    recorded_by: str
    created_at: datetime
    cancelled_at: datetime | None
    is_synthetic: bool


class PlanOut(PlanIn, Recorded):
    pass


class ResultOut(ResultIn, Recorded):
    pass


class ResultSummary(BaseModel):
    total: int
    rework: int
    unlinked: int
    hours: float


class UnitQuantity(BaseModel):
    unit: str
    quantity: float


class ResultPage(Page[ResultOut]):
    summary: ResultSummary
    quantities: list[UnitQuantity]


class UsageOut(UsageIn, Recorded):
    lot: str
    purchase_reference: str
    receipt_reference: str


class ConditionOut(ConditionIn, Recorded):
    revision: int
    previous_id: int | None
    superseded_at: datetime | None
    standard_code: str
    standard_revision: int


class ConditionSummary(BaseModel):
    current: int
    outside: int
    missing: int


class ConditionPage(Page[ConditionOut]):
    summary: ConditionSummary


class ReceiptOut(BaseModel):
    id: int
    project_id: int
    lot: str
    unit: str
    quantity: Decimal
    remaining: Decimal
    received_on: date
    material: str
    receipt_reference: str
    purchase_reference: str
    is_synthetic: bool


class HistoryOut(BaseModel):
    id: str
    entity_id: int
    project_id: int
    occurred_at: datetime
    actor: str
    action: str
    is_synthetic: bool
    before: dict | None = None
    after: dict


class HistorySummary(BaseModel):
    total: int
    changed: int
    cancelled: int


class HistoryPage(Page[HistoryOut]):
    summary: HistorySummary


class ReferenceFilters(Filters):
    project_id: Id
    search: Code | None = None
    process_code: Code | None = None
    part_code: Code | None = None
    applied_on: date | None = None


class ReferenceOut(BaseModel):
    id: int
    label: str
    unit: str | None = None
    process_code: str | None = None


class ProcessAnalysis(Analysis):
    filters: ProcessFilters
    synthetic_count: int
    evidence_total: int
