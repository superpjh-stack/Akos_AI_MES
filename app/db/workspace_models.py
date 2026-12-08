"""사업계획서 업무 모델과 프로젝트 범위 등록부."""

from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import CheckConstraint, Date, DateTime, Float, ForeignKey, Integer, Numeric, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db.models import Base, Common


class WorkspaceSchemaVersion(Base):
    __tablename__ = 'workspace_schema_version'

    version: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    applied_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class MasterCode(Common, Base):
    __tablename__ = 'master_code'
    __table_args__ = (UniqueConstraint('group', 'code', name='uq_master_code_group_code'),)

    group: Mapped[str] = mapped_column(Text)
    code: Mapped[str] = mapped_column(Text)
    label: Mapped[str] = mapped_column(Text)
    specification: Mapped[str | None] = mapped_column(Text)
    unit: Mapped[str | None] = mapped_column(Text)
    active: Mapped[bool] = mapped_column(default=True)
    version: Mapped[int] = mapped_column(default=1)


class QualityStandard(Common, Base):
    __tablename__ = 'quality_standard'
    __table_args__ = (
        UniqueConstraint('code', 'revision', name='uq_quality_standard_revision'),
        CheckConstraint('lower <= upper'),
        CheckConstraint('valid_from <= valid_to'),
    )

    code: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    product_code: Mapped[str | None] = mapped_column(Text)
    unit: Mapped[str | None] = mapped_column(Text)
    lower: Mapped[float | None] = mapped_column(Float)
    upper: Mapped[float | None] = mapped_column(Float)
    judgment_type: Mapped[str] = mapped_column(Text)
    valid_from: Mapped[date] = mapped_column(Date)
    valid_to: Mapped[date | None] = mapped_column(Date)
    revision: Mapped[int] = mapped_column(default=1)
    approved_by: Mapped[str] = mapped_column(Text)
    approved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    active: Mapped[bool] = mapped_column(default=True)
    deactivated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    version: Mapped[int] = mapped_column(default=1)


class WorkStandard(Common, Base):
    __tablename__ = 'work_standard'
    __table_args__ = (
        UniqueConstraint('code', 'revision', name='uq_work_standard_revision'),
        CheckConstraint("status IN ('draft', 'approved')"),
    )

    code: Mapped[str] = mapped_column(Text)
    process_code: Mapped[str] = mapped_column(Text)
    product_code: Mapped[str] = mapped_column(Text)
    ordered_steps: Mapped[list[dict]] = mapped_column(JSONB)
    document_version_id: Mapped[int | None] = mapped_column(
        ForeignKey('document_version.id', ondelete='RESTRICT'), index=True
    )
    revision: Mapped[int] = mapped_column(default=1)
    status: Mapped[str] = mapped_column(Text, default='draft')
    effective_on: Mapped[date | None] = mapped_column(Date)
    approved_by: Mapped[str | None] = mapped_column(Text)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    active: Mapped[bool] = mapped_column(default=True)
    deactivated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    version: Mapped[int] = mapped_column(default=1)



class ProcessRecord(Common):
    project_id: Mapped[int] = mapped_column(ForeignKey('project.id', ondelete='RESTRICT'), index=True)
    version: Mapped[int] = mapped_column(default=1)
    recorded_by: Mapped[str] = mapped_column(Text)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ProcessAssignment:
    process_code: Mapped[str] = mapped_column(Text, index=True)
    operator: Mapped[str | None] = mapped_column(Text)
    equipment_code: Mapped[str | None] = mapped_column(Text)
    part_code: Mapped[str | None] = mapped_column(Text)


class WorkPlan(ProcessRecord, ProcessAssignment, Base):
    __tablename__ = 'work_plan'
    __table_args__ = (CheckConstraint('planned_quantity > 0'), CheckConstraint('planned_hours >= 0'))

    planned_quantity: Mapped[Decimal] = mapped_column(Numeric(14, 3))
    unit: Mapped[str] = mapped_column(Text)
    planned_hours: Mapped[Decimal] = mapped_column(Numeric(14, 3))
    due_on: Mapped[date] = mapped_column(Date, index=True)
    approved: Mapped[bool] = mapped_column(default=False)


class ProcessResult(ProcessRecord, ProcessAssignment, Base):
    __tablename__ = 'process_result'
    __table_args__ = (
        CheckConstraint('quantity > 0'), CheckConstraint('hours >= 0'), CheckConstraint('ended_at >= started_at'),
    )

    plan_id: Mapped[int | None] = mapped_column(ForeignKey('work_plan.id', ondelete='RESTRICT'), index=True)
    quantity: Mapped[Decimal] = mapped_column(Numeric(14, 3))
    unit: Mapped[str] = mapped_column(Text)
    hours: Mapped[Decimal] = mapped_column(Numeric(14, 3))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    ended_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    is_rework: Mapped[bool] = mapped_column(default=False)
    lot: Mapped[str | None] = mapped_column(Text, index=True)


class MaterialUsage(ProcessRecord, Base):
    __tablename__ = 'material_usage'
    __table_args__ = (CheckConstraint('quantity > 0'),)

    receipt_id: Mapped[int] = mapped_column(ForeignKey('goods_receipt.id', ondelete='RESTRICT'), index=True)
    result_id: Mapped[int] = mapped_column(ForeignKey('process_result.id', ondelete='RESTRICT'), index=True)
    quantity: Mapped[Decimal] = mapped_column(Numeric(14, 3))
    unit: Mapped[str] = mapped_column(Text)


class WorkCondition(ProcessRecord, ProcessAssignment, Base):
    __tablename__ = 'work_condition'
    __table_args__ = (CheckConstraint('lower <= upper'),)

    parameter: Mapped[str] = mapped_column(Text)
    value: Mapped[float] = mapped_column(Float)
    unit: Mapped[str] = mapped_column(Text)
    lower: Mapped[float | None] = mapped_column(Float)
    upper: Mapped[float | None] = mapped_column(Float)
    applied_on: Mapped[date] = mapped_column(Date, index=True)
    revision: Mapped[int] = mapped_column(default=1)
    standard_id: Mapped[int] = mapped_column(ForeignKey('work_standard.id', ondelete='RESTRICT'), index=True)
    previous_id: Mapped[int | None] = mapped_column(
        ForeignKey('work_condition.id', ondelete='RESTRICT'), unique=True
    )
    superseded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ProjectRecord(Common):
    project_id: Mapped[int] = mapped_column(ForeignKey('project.id', ondelete='RESTRICT'), index=True)
    recorded_by: Mapped[str] = mapped_column(Text)


class EquipmentObservation(ProjectRecord, Base):
    __tablename__ = 'equipment_observation'
    __table_args__ = (CheckConstraint('work_hours >= 0'),)

    equipment_code: Mapped[str] = mapped_column(Text, index=True)
    process_code: Mapped[str | None] = mapped_column(Text)
    observed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    state: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(Text)
    work_hours: Mapped[float | None] = mapped_column(Float)


class AlarmEvent(ProjectRecord, Base):
    __tablename__ = 'alarm_event'
    __table_args__ = (
        UniqueConstraint('project_id', 'source', 'event_key', name='uq_alarm_source_key'),
        CheckConstraint('cleared_at >= occurred_at'),
    )

    equipment_code: Mapped[str] = mapped_column(Text, index=True)
    code: Mapped[str] = mapped_column(Text, index=True)
    severity: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(Text)
    event_key: Mapped[str] = mapped_column(Text)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    cleared_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    message: Mapped[str] = mapped_column(Text)


class FatPrecheck(ProjectRecord, Base):
    __tablename__ = 'fat_precheck'
    __table_args__ = (UniqueConstraint('project_id', 'source_fat_id', 'standard_revision_id'),)

    item: Mapped[str] = mapped_column(Text)
    standard_revision_id: Mapped[int] = mapped_column(ForeignKey('quality_standard.id', ondelete='RESTRICT'))
    source_fat_id: Mapped[int] = mapped_column(ForeignKey('fat_result.id', ondelete='RESTRICT'), index=True)
    assignee: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, default='open')
    checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    note: Mapped[str] = mapped_column(Text)
    version: Mapped[int] = mapped_column(default=1)


class MaterialSubstitute(ProjectRecord, Base):
    __tablename__ = 'material_substitute'
    __table_args__ = (CheckConstraint('original_id <> candidate_id'),
                      CheckConstraint("status IN ('proposed','approved','rejected')"),)

    original_id: Mapped[int] = mapped_column(ForeignKey('master_code.id', ondelete='RESTRICT'))
    candidate_id: Mapped[int] = mapped_column(ForeignKey('master_code.id', ondelete='RESTRICT'))
    original_code: Mapped[str] = mapped_column(Text)
    candidate_code: Mapped[str] = mapped_column(Text)
    original_spec: Mapped[str | None] = mapped_column(Text)
    candidate_spec: Mapped[str | None] = mapped_column(Text)
    supplier: Mapped[str | None] = mapped_column(Text)
    spec_comparison: Mapped[str] = mapped_column(Text)
    evidence_document_version_id: Mapped[int] = mapped_column(ForeignKey('document_version.id', ondelete='RESTRICT'))
    status: Mapped[str] = mapped_column(Text, default='proposed')
    reviewer: Mapped[str | None] = mapped_column(Text)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    review_note: Mapped[str | None] = mapped_column(Text)
    version: Mapped[int] = mapped_column(default=1)


# Add every workspace model with a project_id, including observations and alarms.
class WorkspaceSettings(Base):
    __tablename__ = 'workspace_settings'
    __table_args__ = (
        CheckConstraint('id = 1'),
        CheckConstraint('equipment_stale_minutes BETWEEN 1 AND 1440'),
        CheckConstraint('default_page_size IN (10,25,50,100)'),
        CheckConstraint('notification_retention_days BETWEEN 1 AND 365'),
        CheckConstraint('version >= 1'),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    equipment_stale_minutes: Mapped[int] = mapped_column(Integer)
    default_page_size: Mapped[int] = mapped_column(Integer)
    notification_retention_days: Mapped[int] = mapped_column(Integer)
    version: Mapped[int] = mapped_column(Integer)
    updated_by: Mapped[str] = mapped_column(Text)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class NotificationRule(Common, Base):
    __tablename__ = 'notification_rule'
    __table_args__ = (
        CheckConstraint("kind IN ('purchase_delays','fat_failures','equipment_stale')"),
        CheckConstraint('threshold > 0'),
        CheckConstraint("recipient_role IN ('admin','manager','estimator','buyer','quality','viewer')"),
        CheckConstraint("channel IN ('in_app','external_unconnected')"),
    )

    project_id: Mapped[int | None] = mapped_column(ForeignKey('project.id', ondelete='RESTRICT'), index=True)
    kind: Mapped[str] = mapped_column(Text)
    threshold: Mapped[int] = mapped_column(Integer)
    recipient_role: Mapped[str] = mapped_column(Text)
    channel: Mapped[str] = mapped_column(Text)
    enabled: Mapped[bool] = mapped_column()
    version: Mapped[int] = mapped_column(Integer, default=1)
    updated_by: Mapped[str] = mapped_column(Text)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class KpiDefinition(Common, Base):
    __tablename__ = 'kpi_definition'
    __table_args__ = (CheckConstraint("direction IN ('higher','lower')"),)

    key: Mapped[str] = mapped_column(Text, unique=True)
    name: Mapped[str] = mapped_column(Text)
    formula_key: Mapped[str] = mapped_column(Text)
    unit: Mapped[str] = mapped_column(Text)
    direction: Mapped[str] = mapped_column(Text)
    active: Mapped[bool] = mapped_column(default=True)
    version: Mapped[int] = mapped_column(default=1)
    updated_by: Mapped[str] = mapped_column(Text)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class KpiTarget(Common, Base):
    __tablename__ = 'kpi_target'
    __table_args__ = (CheckConstraint('target >= 0'), CheckConstraint('valid_from <= valid_to'),)

    definition_id: Mapped[int] = mapped_column(ForeignKey('kpi_definition.id', ondelete='RESTRICT'), index=True)
    project_id: Mapped[int | None] = mapped_column(ForeignKey('project.id', ondelete='RESTRICT'), index=True)
    process_code: Mapped[str | None] = mapped_column(Text)
    target: Mapped[float] = mapped_column(Float)
    valid_from: Mapped[date] = mapped_column(Date)
    valid_to: Mapped[date | None] = mapped_column(Date)
    owner: Mapped[str] = mapped_column(Text)
    revision: Mapped[int] = mapped_column(default=1)
    previous_id: Mapped[int | None] = mapped_column(ForeignKey('kpi_target.id', ondelete='RESTRICT'), unique=True)
    updated_by: Mapped[str] = mapped_column(Text)


class Question(ProjectRecord, Base):
    __tablename__ = 'agent_question'
    user_id: Mapped[int] = mapped_column(Integer, index=True)
    area: Mapped[str] = mapped_column(Text)
    query_type: Mapped[str | None] = mapped_column(Text)
    question: Mapped[str] = mapped_column(Text)
    mode: Mapped[str] = mapped_column(Text)
    start: Mapped[date | None] = mapped_column(Date)
    end: Mapped[date | None] = mapped_column(Date)
    include_synthetic: Mapped[bool] = mapped_column(default=False)
    as_of: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    answer: Mapped[dict] = mapped_column(JSONB)
    evidence_ids: Mapped[list[dict]] = mapped_column(JSONB)


class Decision(ProjectRecord, Base):
    __tablename__ = 'agent_decision'
    problem_type: Mapped[str] = mapped_column(Text, server_default='other')
    issue: Mapped[str] = mapped_column(Text)
    options: Mapped[list[dict]] = mapped_column(JSONB)
    selected_option: Mapped[str] = mapped_column(Text)
    rationale: Mapped[str] = mapped_column(Text)
    evidence_ids: Mapped[list[dict]] = mapped_column(JSONB)
    version: Mapped[int] = mapped_column(default=1)


class Recommendation(ProjectRecord, Base):
    __tablename__ = 'agent_recommendation'
    rule_id: Mapped[int] = mapped_column(ForeignKey('notification_rule.id', ondelete='RESTRICT'), index=True)
    kind: Mapped[str] = mapped_column(Text)
    recipient_role: Mapped[str] = mapped_column(Text)
    entity_kind: Mapped[str] = mapped_column(Text)
    entity_id: Mapped[int] = mapped_column(Integer)
    occurrence_key: Mapped[str] = mapped_column(Text, unique=True)
    threshold: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(Text, default='open')
    assignee: Mapped[int | None] = mapped_column(ForeignKey('app_user.id', ondelete='SET NULL'))
    version: Mapped[int] = mapped_column(default=1)


# NULL explicitly represents global applicability. The ORM includes global rows plus assigned projects.
GLOBAL_OR_PROJECT_SCOPED_MODELS: tuple[type[Base], ...] = (NotificationRule, KpiTarget,)

PROJECT_SCOPED_MODELS: tuple[type[Base], ...] = (
    Question, Decision, Recommendation, WorkPlan, ProcessResult, MaterialUsage, WorkCondition, EquipmentObservation, AlarmEvent, FatPrecheck, MaterialSubstitute,
)


# Explicit synthetic rebuild order. Register project-owned workspace rows here,
# with dependent models before the models they reference.
SYNTHETIC_RESET_MODELS: tuple[type[Base], ...] = (
    Recommendation, Decision, Question, KpiTarget, NotificationRule, MaterialSubstitute, FatPrecheck, AlarmEvent, EquipmentObservation, MaterialUsage, WorkCondition, ProcessResult, WorkPlan,
)
