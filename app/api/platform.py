"""프로젝트 운영 API. 인증·역할·프로젝트 접근 제어 적용."""
from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy.orm import Session

from app.api.dependencies import get_db
from app.api.workspace.fat_contracts import ResultFilters
from app.services.workspace.fat_analysis import result_list
from app.services import operations as service

router = APIRouter(prefix="/api/platform", tags=["프로젝트 운영"])
DB = Depends(get_db, scope="function")
Text = Annotated[str, Field(min_length=1, max_length=200)]
Quantity = Annotated[Decimal, Field(gt=0, max_digits=14, decimal_places=3, allow_inf_nan=False)]


class Input(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    recorded_by: Text


class ProjectIn(Input):
    project_code: Annotated[str, Field(min_length=1, max_length=80, pattern=r"^[A-Za-z0-9_-]+$")] | None = None
    name: Text
    customer: Text
    industry: Text
    is_synthetic: bool = False


class PurchaseIn(Input):
    reference: Text
    material: Text
    supplier: Text
    quantity: Quantity
    unit: Text = "EA"
    ordered_on: date
    needed_on: date
    promised_on: date | None = None

    @model_validator(mode="after")
    def dates(self):
        if self.needed_on < self.ordered_on or (self.promised_on and self.promised_on < self.ordered_on):
            raise ValueError("필요일·약속일은 발주일보다 앞설 수 없습니다")
        return self


class ReceiptIn(Input):
    reference: Text
    quantity: Quantity
    received_on: date
    lot: Text


class FatIn(Input):
    product_code: Text | None = None
    item_code: Text
    standard: Text
    tested_on: date
    result: Literal["PASS", "FAIL"]
    issue: Annotated[str, Field(max_length=2000)] = ""
    action: Annotated[str, Field(max_length=2000)] = ""
    previous_id: Annotated[int, Field(gt=0)] | None = None

    @model_validator(mode="after")
    def evidence(self):
        if self.result == "FAIL" and not self.issue:
            raise ValueError("FAIL에는 실패 내용을 입력해야 합니다")
        if self.previous_id and not self.action:
            raise ValueError("재시험에는 조치 내용을 입력해야 합니다")
        return self


@router.get("/overview")
def overview(include_synthetic: bool = False, db: Session = DB):
    return service.overview(db, include_synthetic)


@router.get("/projects")
def projects(include_synthetic: bool = False, db: Session = DB):
    return service.projects(db, include_synthetic)


@router.post("/projects", status_code=201)
def create_project(data: ProjectIn, db: Session = DB):
    return service.create_project(db, data.model_dump())


@router.get("/projects/{project_id}")
def project_detail(project_id: int, db: Session = DB):
    return service.detail(db, project_id)


@router.post("/projects/{project_id}/purchases", status_code=201)
def purchase(project_id: int, data: PurchaseIn, db: Session = DB):
    return service.add_purchase(db, project_id, data.model_dump())


@router.post("/purchases/{purchase_id}/receipts", status_code=201)
def receive(purchase_id: int, data: ReceiptIn, db: Session = DB):
    return service.receive(db, purchase_id, data.model_dump())


@router.post("/projects/{project_id}/fat", status_code=201)
def fat(project_id: int, data: FatIn, db: Session = DB):
    return service.add_fat(db, project_id, data.model_dump())


@router.get('/purchases')
def purchase_list(project_code: str = '', needed_on: date | None = None, status: str = '',
                  include_synthetic: bool = False, db: Session = DB):
    rows = []
    for p in service.projects(db, include_synthetic):
        if project_code.casefold() not in p['project_code'].casefold():
            continue
        for row in service.detail(db, p['id'])['purchases']:
            if needed_on and row['needed_on'] != needed_on.isoformat():
                continue
            if status and row['risk'] != status:
                continue
            rows.append(row | {'project_code': p['project_code'], 'project_name': p['name']})
    return rows


@router.get('/fat-results')
def fat_list(filters: Annotated[ResultFilters, Query()], db: Session = DB):
    return result_list(db, filters)
