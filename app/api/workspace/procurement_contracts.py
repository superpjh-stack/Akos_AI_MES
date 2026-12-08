from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.api.workspace.contracts import Filters
from app.api.workspace.master_contracts import Code, Label


class ProcurementFilters(Filters):
    needed_on: date | None = None
    project_code: Label | None = None
    material: Label | None = None
    lot: Label | None = None
    supplier: Label | None = None
    status: Label | None = None
    risk: Label | None = None
    record_id: int | None = Field(None, gt=0)
    search: Label | None = None
    choice_id: Label | None = None
    sort: Literal['date'] = 'date'


class MaterialHistoryFilters(ProcurementFilters):
    receipt_id: int | None = Field(None, gt=0)


class Version(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    version: int = Field(ge=1)


class OrderEdit(Version):
    quantity: Annotated[Decimal, Field(gt=0, max_digits=14, decimal_places=3, allow_inf_nan=False)] | None = None
    needed_on: date | None = None
    promised_on: date | None = None
    supplier: Label | None = None

    @model_validator(mode='after')
    def changes(self):
        keys = self.model_fields_set - {'version'}
        if not keys or any(getattr(self, key) is None for key in keys - {'promised_on'}):
            raise ValueError('변경할 필드를 입력하세요.')
        return self


class Proposal(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    project_id: int = Field(gt=0)
    original_code: Code
    candidate_code: Code
    spec_comparison: str = Field(min_length=1, max_length=4000)
    supplier: Label | None = None
    evidence_document_version_id: int = Field(gt=0)


class ProposalEdit(Proposal, Version):
    pass


class Review(Version):
    status: Literal['approved', 'rejected']
    review_note: str = Field(min_length=1, max_length=4000)
