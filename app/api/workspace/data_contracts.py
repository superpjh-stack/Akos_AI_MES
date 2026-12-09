"""데이터 조회·시각화·출력에 공유하는 명시적 필드 계약."""

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.api.workspace.contracts import Filters, Page, SeriesPoint

Area = Literal['purchases', 'fat', 'process']
Kind = Literal['receipt', 'usage', 'process', 'fat', 'document']
Term = Annotated[str, Field(max_length=100, pattern=r'^[^\x00]*$')]
FIELDS = {
    'purchases': (
        'id',
        'project_id',
        'reference',
        'material',
        'supplier',
        'quantity',
        'unit',
        'ordered_on',
        'needed_on',
        'promised_on',
        'status',
        'is_synthetic',
        'source_href',
    ),
    'fat': (
        'id',
        'project_id',
        'item_code',
        'product_code',
        'standard',
        'tested_on',
        'result',
        'previous_id',
        'is_synthetic',
        'source_href',
    ),
    'process': (
        'id',
        'project_id',
        'process_code',
        'part_code',
        'lot',
        'quantity',
        'unit',
        'hours',
        'started_at',
        'ended_at',
        'is_rework',
        'is_synthetic',
        'source_href',
    ),
}


class DataFilters(Filters):
    model_config = ConfigDict(extra='forbid')


class AreaFilters(DataFilters):
    area: Area


class ExportInput(AreaFilters):
    model_config = ConfigDict(extra='forbid')
    fields: list[str] = Field(min_length=1, max_length=20)
    format: Literal['csv', 'xlsx']
    snapshot: Annotated[str, Field(pattern=r'^[a-f0-9]{32}$')] | None = None

    @model_validator(mode='after')
    def allowed_fields(self):
        if len(set(self.fields)) != len(self.fields) or set(self.fields) - set(FIELDS[self.area]):
            raise ValueError('영역별 출력 필드를 확인하세요.')
        return self


class SearchFilters(DataFilters):
    mode: Literal['keyword', 'semantic'] = 'keyword'
    sample_only: bool = False
    lot: Term | None = None
    q: Term | None = None
    kind: Kind | None = None
    category: Term | None = None


class SearchHit(BaseModel):
    score: float | None = None
    source_location: dict | None = None
    source_filename: str | None = None
    kind: Kind
    id: int
    project_id: int
    project_code: str
    day: date
    label: str
    description: str
    href: str
    is_synthetic: bool


class Record(BaseModel):
    source_href: str
    id: int
    project_id: int
    is_synthetic: bool


class Purchase(Record):
    reference: str
    material: str
    supplier: str
    quantity: Decimal
    unit: str
    ordered_on: date
    needed_on: date
    promised_on: date | None
    status: str


class Fat(Record):
    item_code: str
    product_code: str | None
    standard: str
    tested_on: date
    result: str
    previous_id: int | None


class Process(Record):
    process_code: str
    part_code: str | None
    lot: str | None
    quantity: Decimal
    unit: str
    hours: Decimal
    started_at: datetime
    ended_at: datetime
    is_rework: bool


class Preview(Page[Purchase | Fat | Process]):
    snapshot: str
    as_of: datetime
    fields: list[str]


class SeriesFilters(AreaFilters):
    metric: Literal['count', 'promise_days', 'failure_rate', 'actual_hours'] = 'count'
    aggregation: Literal['day', 'week', 'month'] = 'day'

    @model_validator(mode='after')
    def applicable_metric(self):
        if self.metric not in (
            'count',
            {'purchases': 'promise_days', 'fat': 'failure_rate', 'process': 'actual_hours'}[self.area],
        ):
            raise ValueError('해당 영역에서 제공하는 지표를 선택하세요.')
        return self


class Series(Page[Purchase | Fat | Process]):
    as_of: datetime
    synthetic_count: int
    missing_count: int
    points: list[SeriesPoint]


class TrainingFilters(DataFilters):
    status: Literal['done', 'unfinished'] | None = None
    readiness: Literal['ready', 'needs_review'] | None = None


class TrainingRow(BaseModel):
    id: int
    project_code: str
    status: str
    is_synthetic: bool
    has_actual_cost: bool
    has_actual_days: bool
    has_confirmed_quote: bool
    cost_usable: bool
    days_usable: bool
    learnable: bool


class TrainingPage(Page[TrainingRow]):
    candidate_count: int
    cost_missing: int
    days_missing: int
    paired_truth: int
    learnable_count: int
    as_of: datetime


class SourceCategory(BaseModel):
    category: str
    versions: int
    awaiting_review: int
    failed: int
    current: int


class SourceProject(BaseModel):
    id: int
    project_code: str
    is_synthetic: bool
    categories: list[SourceCategory] = []
    batches: int
    versions: int
    awaiting_review: int
    failed: int


class SourceSummary(BaseModel):
    versions: int
    awaiting_review: int
    failed: int
    batches: int


class SourcePage(Page[SourceProject]):
    summary: SourceSummary


class DocumentQueueFilters(DataFilters):
    category: Term | None = None
    processing: Literal['review', 'failed', 'current', 'all'] = 'review'


class DocumentQueueItem(BaseModel):
    id: int
    project_id: int
    project_code: str
    title: str
    category: str
    revision: int
    review_status: str
    run_status: str | None
    is_current: bool
    is_synthetic: bool
    created_at: datetime
