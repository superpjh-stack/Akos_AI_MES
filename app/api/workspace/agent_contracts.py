from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.api.workspace.contracts import Filters

Area = Literal['all', 'purchase', 'fat', 'process', 'quality']
QueryType = Literal['purchase_delays', 'fat_failures', 'process_progress', 'quality_summary']
ProblemType = Literal['delivery', 'quality', 'cost', 'production', 'other']
Kind = Literal['purchase_delays', 'fat_failures', 'equipment_stale']
Status = Literal['open', 'acknowledged', 'snoozed', 'done']
Id = Annotated[int, Field(gt=0)]
Note = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000, pattern=r'^[^\x00]*$')]
AREAS = {'purchase_delays': 'purchase', 'fat_failures': 'fat', 'process_progress': 'process', 'quality_summary': 'quality'}


class Input(BaseModel):
    model_config = ConfigDict(extra='forbid')


class Ask(Input):
    project_id: Id
    area: Area
    question: Note
    query_type: QueryType | None
    start: date | None = None
    end: date | None = None
    include_synthetic: bool = False

    @model_validator(mode='after')
    def valid_query(self):
        if self.query_type and self.area not in ('all', AREAS[self.query_type]):
            raise ValueError('선택한 업무 범위와 조회 유형이 다릅니다.')
        if self.start and self.end and self.end < self.start:
            raise ValueError('시작일이 종료일보다 늦습니다.')
        return self


class HistoryFilters(Filters):
    area: Area | None = None
    mode: Literal['structured', 'unconnected'] | None = None
    search: Note | None = None
    user_id: int | None = None
    sort: Literal['date'] = 'date'


class Option(Input):
    label: Note
    delivery_impact: Note
    quality_impact: Note
    cost_impact: Note | None = None


class Source(Input):
    kind: Literal['purchase_order', 'fat_result', 'work_plan', 'process_result', 'equipment_observation']
    id: Id


class Review(Input):
    project_id: Id
    issue: Note
    problem_type: ProblemType = 'other'
    options: list[Option] = Field(min_length=2, max_length=10)
    selected_option: Note
    rationale: Note
    evidence_ids: list[Source] = Field(min_length=1, max_length=50)
    include_synthetic: bool = False

    @model_validator(mode='after')
    def valid_options(self):
        labels = {o.label for o in self.options}
        if len(labels) != len(self.options) or self.selected_option not in labels:
            raise ValueError('중복되지 않는 대안과 선택 대안을 확인하세요.')
        return self


class SearchFilters(Filters):
    search: Note | None = None
    sort: Literal['date'] = 'date'


class DecisionFilters(SearchFilters):
    problem_type: ProblemType | None = None


class ChoiceFilters(SearchFilters):
    choice_id: Id | None = None


class EvidenceFilters(ChoiceFilters):
    project_id: Id
    kind: Literal['purchase_order', 'fat_result', 'work_plan', 'process_result', 'equipment_observation']


class RecFilters(Filters):
    kind: Kind | None = None
    severity: Literal['warning', 'critical'] | None = None
    status: Status | None = None
    sort: Literal['date'] = 'date'


class Handle(Input):
    status: Literal['acknowledged', 'snoozed', 'done']
    version: Id
    assignee: Id | None = None
