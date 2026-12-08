"""업무 화면의 공통 필터, 목록, 지표와 근거 계약."""

from datetime import date, datetime
from typing import Generic, Self, TypeVar

from pydantic import BaseModel, Field, model_validator

T = TypeVar('T')


class Filters(BaseModel):
    project_id: int | None = None
    start: date | None = None
    end: date | None = None
    include_synthetic: bool = False
    page: int = Field(1, ge=1)
    page_size: int = Field(25, ge=1, le=100)

    @model_validator(mode='after')
    def validate_date_range(self) -> Self:
        if self.start is not None and self.end is not None and self.start > self.end:
            raise ValueError('시작일이 종료일보다 늦을 수 없습니다.')
        return self


class Page(BaseModel, Generic[T]):
    items: list[T]
    total: int
    page: int
    page_size: int


class Evidence(BaseModel):
    kind: str
    id: int
    project_id: int | None
    label: str
    href: str


class Metric(BaseModel):
    key: str
    label: str
    value: float | None
    unit: str
    numerator: float | None = None
    denominator: float | None = None
    formula: str
    unavailable_reason: str | None = None


class SeriesPoint(BaseModel):
    label: str
    value: float | None


class Analysis(BaseModel):
    as_of: datetime
    filters: Filters
    metrics: list[Metric]
    series: dict[str, list[SeriesPoint]]
    missing_counts: dict[str, int]
    evidence: list[Evidence]
