"""설비 관측, 알람 및 사전점검 계약."""

from datetime import UTC, date, datetime
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, BeforeValidator, ConfigDict, Field, FiniteFloat, field_validator, model_validator

from app.api.workspace.contracts import Filters, Page
from app.api.workspace.master_contracts import Code, Label, Notes
from app.api.workspace.process_contracts import Code as AssignmentCode

Severity = Literal['info', 'warning', 'critical']
State = Literal['running', 'idle', 'stopped', 'unknown']
Source = Literal['manual', 'csv']
Status = Literal['open', 'done']
PositiveId = Annotated[int, Field(gt=0)]


class FatFilters(Filters):
    record_id: PositiveId | None = None
    equipment_code: AssignmentCode | None = None
    process_code: AssignmentCode | None = None
    code: Code | None = None
    severity: Severity | None = None
    clearance: Literal['missing', 'cleared'] | None = None
    item: Label | None = None
    search: Label | None = None
    choice_id: Label | None = None
    equipment_type: Label | None = None
    source_fat_id: PositiveId | None = None
    observation_state: State | None = None
    freshness: Literal["stale", "recent"] | None = None
    check_status: Status | None = None
    assignee: Label | None = None
    latest_only: bool = False
    sort: Literal['date'] = 'date'


class ResultFilters(Filters):
    # The pre-workspace interface returns an array when page is omitted.
    page: int | None = Field(None, ge=1)
    item: Label | None = None
    project_code: str = ''
    tested_on: date | None = None
    result: str = ''
    latest_only: bool = True
    record_id: PositiveId | None = None
    sort: str = 'date'

    @model_validator(mode='after')
    def validate_paged_sort(self):
        if self.page is not None and self.sort != 'date':
            raise ValueError('지원하는 정렬 필드는 date입니다.')
        return self


def _iso_time(value):
    if isinstance(value, datetime) or (isinstance(value, str) and ('T' in value.upper() or ' ' in value)):
        return value
    raise ValueError('시간대가 있는 ISO 시각을 입력하세요.')


EventTime = Annotated[AwareDatetime, BeforeValidator(_iso_time)]


class Input(BaseModel):
    model_config = ConfigDict(extra='forbid')

    @field_validator('*', mode='before')
    @classmethod
    def reject_null_character(cls, value):
        if isinstance(value, str) and '\x00' in value:
            raise ValueError('널 문자는 입력할 수 없습니다.')
        return value


class ObservationIn(Input):
    project_id: PositiveId
    equipment_code: AssignmentCode
    process_code: AssignmentCode | None = None
    observed_at: EventTime
    state: State
    work_hours: Annotated[FiniteFloat, Field(ge=0)] | None = None
    source: Literal['manual'] = 'manual'

    @field_validator('observed_at')
    @classmethod
    def past(cls, value):
        if value > datetime.now(UTC):
            raise ValueError('관측 시각은 미래일 수 없습니다.')
        return value


class AlarmData(Input):
    project_id: PositiveId
    equipment_code: AssignmentCode
    code: Code
    severity: Severity
    event_key: Label
    occurred_at: EventTime
    cleared_at: EventTime | None = None
    message: Notes = ''

    @model_validator(mode='after')
    def chronology(self):
        now = datetime.now(UTC)
        if self.occurred_at > now or (self.cleared_at and self.cleared_at > now):
            raise ValueError('알람 시각은 미래일 수 없습니다.')
        if self.cleared_at and self.cleared_at < self.occurred_at:
            raise ValueError('해제 시각은 발생 시각보다 빠를 수 없습니다.')
        return self


class AlarmIn(AlarmData):
    source: Literal['manual'] = 'manual'


class Record(BaseModel):
    id: int
    recorded_by: str
    is_synthetic: bool


class ObservationOut(ObservationIn, Record):
    stale: bool
    stale_minutes: int


class ObservationSummary(BaseModel):
    total: int
    equipment: int
    stopped: int
    stale: int


class ObservationPage(Page[ObservationOut]):
    stale_minutes: int
    as_of: datetime
    summary: ObservationSummary


class AlarmOut(AlarmData, Record):
    source: Source
    duration_seconds: float | None


class AlarmSummary(BaseModel):
    total: int
    critical: int
    missing_clearance: int


class AlarmFrequency(BaseModel):
    label: str
    count: int


class AlarmPage(Page[AlarmOut]):
    summary: AlarmSummary
    by_code: list[AlarmFrequency]
    by_equipment: list[AlarmFrequency]


class CheckIn(Input):
    project_id: PositiveId
    item: Label
    standard_revision_id: PositiveId
    source_fat_id: PositiveId
    assignee: Label
    note: Notes = ''


class CheckUpdate(Input):
    version: PositiveId
    assignee: Label
    note: Notes = ''
    status: Status


class Candidate(BaseModel):
    project_id: int
    item: str
    source_fat_id: int
    issue: str
    tested_on: date
    standard_revision_id: int
    standard_code: str
    standard_name: str
    revision: int
    judgment_type: str
    lower: float | None
    upper: float | None
    unit: str | None
    product_code: str | None
    is_synthetic: bool


class CheckOut(Candidate, Record):
    assignee: str
    status: Status
    note: str
    checked_at: datetime | None
    version: int


class CheckSummary(BaseModel):
    open: int
    done: int


class CheckPage(Page[CheckOut]):
    summary: CheckSummary


class FailedTest(BaseModel):
    id: int
    project_id: int
    item_code: str
    product_code: str | None
    issue: str
    action: str
    tested_on: date
    previous_id: int | None
    is_synthetic: bool


class FailureGroup(BaseModel):
    item: str
    count: int
    repeat_projects: int
    cumulative_percent: float


class FailureAnalysis(BaseModel):
    failure_count: int
    test_count: int
    groups: list[FailureGroup]
    actions: dict[str, int]
    history: Page[FailedTest]


class Choice(BaseModel):
    id: int | str
    label: str
