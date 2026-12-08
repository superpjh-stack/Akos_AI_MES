"""기준정보 편집과 조회 입력."""

from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, Field, FiniteFloat, StringConstraints, model_validator

from app.api.workspace.contracts import Filters

Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Code = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Notes = Annotated[str, StringConstraints(strip_whitespace=True, max_length=4000)]


class MasterCodeInput(BaseModel):
    group: Code
    code: Code
    label: Label
    specification: Notes | None = None
    unit: Code | None = None
    active: bool = True


class QualityInput(BaseModel):
    code: Code
    name: Label
    product_code: Code | None = None
    unit: Code | None = None
    lower: FiniteFloat | None = None
    upper: FiniteFloat | None = None
    judgment_type: Code = 'numeric'
    valid_from: date
    valid_to: date | None = None
    active: bool = True

    @model_validator(mode='after')
    def check_bounds_and_dates(self):
        if self.lower is not None and self.upper is not None and self.lower > self.upper:
            raise ValueError('하한은 상한보다 클 수 없습니다.')
        if self.valid_to is not None and self.valid_to < self.valid_from:
            raise ValueError('유효 종료일은 시작일보다 빠를 수 없습니다.')
        return self


class WorkStep(BaseModel):
    instruction: Notes = Field(min_length=1)
    condition: Notes | None = None
    check_item: Notes | None = None


class StandardInput(BaseModel):
    code: Code
    process_code: Code
    product_code: Code
    ordered_steps: list[WorkStep] = Field(min_length=1, max_length=100)
    document_version_id: int | None = Field(None, gt=0)
    effective_on: date | None = None


class VersionCheck(BaseModel):
    version: int = Field(ge=1)


class MasterCodeUpdate(MasterCodeInput, VersionCheck):
    pass


class QualityUpdate(QualityInput, VersionCheck):
    pass


class StandardUpdate(StandardInput, VersionCheck):
    pass


class MasterFilters(Filters):
    group: Code | None = None
    code: Code | None = None
    name: Label | None = None
    product_code: Code | None = None
    process_code: Code | None = None
    revision: int | None = Field(None, ge=1)
    active: bool | None = None
    status: Literal['draft', 'approved'] | None = None
    applied_on: date | None = None
    sort: str = 'code'
