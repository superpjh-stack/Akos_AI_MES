"""Actionable equipment monitoring, using the same scoped observation rules."""
from pydantic import BaseModel
from app.api.workspace.analytics_contracts import Device, Observation, EquipmentReport
from app.api.workspace.contracts import Page


class NamedDevice(Device):
    equipment_name: str
    project_name: str | None


class NamedObservation(Observation):
    project_name: str


class EquipmentSummary(BaseModel):
    running: int
    idle: int
    stopped: int
    unknown: int


class EquipmentWorkbench(EquipmentReport):
    summary: EquipmentSummary
    equipment: Page[NamedDevice]
    rows: Page[NamedObservation]
