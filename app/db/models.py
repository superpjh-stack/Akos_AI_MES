"""표 정의. 열의 뜻은 docs/설계/01-데이터.md에 있다."""

from datetime import date, datetime

from sqlalchemy import BigInteger, Boolean, Date, DateTime, ForeignKey, Integer, Numeric, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


class Common:
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    is_synthetic: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")


def _fk(target: str, nullable: bool = False):
    return mapped_column(ForeignKey(target, ondelete="CASCADE" if not nullable else "SET NULL"), nullable=nullable)


class Project(Common, Base):
    __tablename__ = "project"
    project_code: Mapped[str] = mapped_column(Text, unique=True)
    name: Mapped[str] = mapped_column(Text)
    customer: Mapped[str] = mapped_column(Text)
    industry: Mapped[str] = mapped_column(Text)
    install_country: Mapped[str] = mapped_column(Text, default="KR")
    install_overseas: Mapped[bool] = mapped_column(Boolean, default=False)
    install_distance_km: Mapped[int | None] = mapped_column(Integer)
    install_included: Mapped[bool] = mapped_column(Boolean, default=False)
    electrical_included: Mapped[bool] = mapped_column(Boolean, default=False)
    free_issue: Mapped[bool] = mapped_column(Boolean, default=False)
    order_date: Mapped[date | None] = mapped_column(Date)
    requested_days: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(Text, default="quote")  # quote / active / done
    customer_claims: Mapped[int | None] = mapped_column(Integer)

    items: Mapped[list["ProjectItem"]] = relationship(
        back_populates="project", cascade="all, delete-orphan", order_by="ProjectItem.seq"
    )
    quotes: Mapped[list["Quote"]] = relationship(
        back_populates="project", cascade="all, delete-orphan", order_by="Quote.version"
    )
    budget: Mapped["Budget | None"] = relationship(back_populates="project", cascade="all, delete-orphan", uselist=False)
    bom_lines: Mapped[list["BomLine"]] = relationship(back_populates="project", cascade="all, delete-orphan")
    settlement: Mapped["Settlement | None"] = relationship(
        back_populates="project", cascade="all, delete-orphan", uselist=False
    )


class ProjectItem(Common, Base):
    __tablename__ = "project_item"
    __table_args__ = (UniqueConstraint("project_id", "seq"),)
    project_id: Mapped[int] = _fk("project.id")
    seq: Mapped[int] = mapped_column(Integer)
    name: Mapped[str] = mapped_column(Text)
    equipment_type: Mapped[str] = mapped_column(Text)
    width_mm: Mapped[int | None] = mapped_column(Integer)
    length_mm: Mapped[int | None] = mapped_column(Integer)
    payload_ton: Mapped[float | None] = mapped_column(Numeric(10, 3, asdecimal=False))
    quantity: Mapped[int] = mapped_column(Integer, default=1)

    project: Mapped[Project] = relationship(back_populates="items")


class Quote(Common, Base):
    __tablename__ = "quote"
    __table_args__ = (UniqueConstraint("project_id", "version"),)
    project_id: Mapped[int] = _fk("project.id")
    version: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[str] = mapped_column(Text, default="draft")  # draft / confirmed
    quote_no: Mapped[str | None] = mapped_column(Text)
    quote_date: Mapped[date | None] = mapped_column(Date)
    profit_rate: Mapped[float] = mapped_column(Numeric(8, 5, asdecimal=False), default=0.07)
    overhead_rate: Mapped[float] = mapped_column(Numeric(8, 5, asdecimal=False), default=0.05)
    safety_rate: Mapped[float] = mapped_column(Numeric(8, 5, asdecimal=False), default=0.0266)
    safety_applied: Mapped[bool] = mapped_column(Boolean, default=False)
    nego_amount: Mapped[int] = mapped_column(BigInteger, default=0)
    total_amount: Mapped[int] = mapped_column(BigInteger, default=0)
    delivery_days: Mapped[int | None] = mapped_column(Integer)
    validity_days: Mapped[int] = mapped_column(Integer, default=30)
    remarks: Mapped[str | None] = mapped_column(Text)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    confirmed_by: Mapped[str | None] = mapped_column(Text)
    cover_title: Mapped[str | None] = mapped_column(Text)
    # 확정 시점의 견적 전체(품목·내역·금액). 확정 뒤에 품목이 바뀌어도 확정한 숫자가 바뀌지 않게 한다.
    snapshot: Mapped[dict | None] = mapped_column(JSONB)

    project: Mapped[Project] = relationship(back_populates="quotes")
    lines: Mapped[list["QuoteLine"]] = relationship(
        back_populates="quote", cascade="all, delete-orphan", order_by="QuoteLine.seq"
    )
    predictions: Mapped[list["Prediction"]] = relationship(
        back_populates="quote", cascade="all, delete-orphan", order_by="Prediction.id"
    )


class QuoteLine(Common, Base):
    __tablename__ = "quote_line"
    quote_id: Mapped[int] = _fk("quote.id")
    item_id: Mapped[int] = _fk("project_item.id")
    category: Mapped[str] = mapped_column(Text)  # material / labor / transport / equipment
    seq: Mapped[int] = mapped_column(Integer, default=0)
    name: Mapped[str] = mapped_column(Text)
    spec: Mapped[str | None] = mapped_column(Text)
    unit: Mapped[str | None] = mapped_column(Text)
    quantity: Mapped[float] = mapped_column(Numeric(14, 3, asdecimal=False), default=0)
    unit_price: Mapped[int] = mapped_column(BigInteger, default=0)
    amount: Mapped[int] = mapped_column(BigInteger, default=0)
    excluded: Mapped[bool] = mapped_column(Boolean, default=False)
    labor_kind: Mapped[str | None] = mapped_column(Text)

    quote: Mapped[Quote] = relationship(back_populates="lines")
    item: Mapped[ProjectItem] = relationship()


class Budget(Common, Base):
    __tablename__ = "budget"
    project_id: Mapped[int] = mapped_column(ForeignKey("project.id", ondelete="CASCADE"), unique=True)
    contract_amount: Mapped[int | None] = mapped_column(BigInteger)
    material_total: Mapped[int | None] = mapped_column(BigInteger)
    labor_total: Mapped[int | None] = mapped_column(BigInteger)
    expense_total: Mapped[int | None] = mapped_column(BigInteger)
    design_cost: Mapped[int | None] = mapped_column(BigInteger)
    direct_cost_total: Mapped[int | None] = mapped_column(BigInteger)
    indirect_cost: Mapped[int | None] = mapped_column(BigInteger)
    admin_cost: Mapped[int | None] = mapped_column(BigInteger)
    total_cost: Mapped[int | None] = mapped_column(BigInteger)
    detail: Mapped[list | None] = mapped_column(JSONB)

    project: Mapped[Project] = relationship(back_populates="budget")


class BomLine(Common, Base):
    __tablename__ = "bom_line"
    project_id: Mapped[int] = _fk("project.id")
    item_id: Mapped[int | None] = _fk("project_item.id", nullable=True)
    sheet: Mapped[str | None] = mapped_column(Text)
    line_no: Mapped[str | None] = mapped_column(Text)
    maker: Mapped[str | None] = mapped_column(Text)
    vendor: Mapped[str | None] = mapped_column(Text)
    kind: Mapped[str | None] = mapped_column(Text)
    kind_detail: Mapped[str | None] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    drawing_no: Mapped[str | None] = mapped_column(Text)
    spec: Mapped[str | None] = mapped_column(Text)
    material: Mapped[str | None] = mapped_column(Text)
    quantity: Mapped[float | None] = mapped_column(Numeric(14, 3, asdecimal=False))
    unit: Mapped[str | None] = mapped_column(Text)
    total_quantity: Mapped[float | None] = mapped_column(Numeric(14, 3, asdecimal=False))
    unit_price: Mapped[int | None] = mapped_column(BigInteger)
    amount: Mapped[int | None] = mapped_column(BigInteger)
    free_issue: Mapped[bool] = mapped_column(Boolean, default=False)
    lead_time_days: Mapped[int | None] = mapped_column(Integer)
    imported: Mapped[bool | None] = mapped_column(Boolean)
    note: Mapped[str | None] = mapped_column(Text)

    project: Mapped[Project] = relationship(back_populates="bom_lines")
    item: Mapped["ProjectItem | None"] = relationship()


class Settlement(Common, Base):
    __tablename__ = "settlement"
    project_id: Mapped[int] = mapped_column(ForeignKey("project.id", ondelete="CASCADE"), unique=True)
    material_cost: Mapped[int | None] = mapped_column(BigInteger)
    labor_cost: Mapped[int | None] = mapped_column(BigInteger)
    expense_cost: Mapped[int | None] = mapped_column(BigInteger)
    design_cost: Mapped[int | None] = mapped_column(BigInteger)
    actual_cost: Mapped[int] = mapped_column(BigInteger)
    delivered_date: Mapped[date] = mapped_column(Date)
    actual_days: Mapped[int | None] = mapped_column(Integer)
    actual_md_design: Mapped[float | None] = mapped_column(Numeric(10, 1, asdecimal=False))
    actual_md_fabrication: Mapped[float | None] = mapped_column(Numeric(10, 1, asdecimal=False))
    actual_md_assembly: Mapped[float | None] = mapped_column(Numeric(10, 1, asdecimal=False))

    project: Mapped[Project] = relationship(back_populates="settlement")


class ModelVersion(Common, Base):
    __tablename__ = "model_version"
    version: Mapped[int] = mapped_column(Integer, unique=True)
    trained_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    data_stage: Mapped[str] = mapped_column(Text)  # synthetic / mixed / real
    n_real: Mapped[int] = mapped_column(Integer, default=0)
    n_synthetic: Mapped[int] = mapped_column(Integer, default=0)
    eval_data: Mapped[str] = mapped_column(Text)  # synthetic / real
    metrics: Mapped[dict] = mapped_column(JSONB, default=dict)
    weights: Mapped[dict] = mapped_column(JSONB, default=dict)
    artifact_path: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=False)


class Prediction(Common, Base):
    __tablename__ = "prediction"
    quote_id: Mapped[int] = _fk("quote.id")
    model_version_id: Mapped[int] = _fk("model_version.id")
    cost_pred: Mapped[int] = mapped_column(BigInteger)
    cost_low: Mapped[int] = mapped_column(BigInteger)
    cost_high: Mapped[int] = mapped_column(BigInteger)
    days_pred: Mapped[int] = mapped_column(Integer)
    days_low: Mapped[int] = mapped_column(Integer)
    days_high: Mapped[int] = mapped_column(Integer)
    formula_cost: Mapped[int] = mapped_column(BigInteger)
    margin_rate: Mapped[float | None] = mapped_column(Numeric(8, 5, asdecimal=False))
    risk: Mapped[dict] = mapped_column(JSONB, default=dict)
    shap_cost: Mapped[list] = mapped_column(JSONB, default=list)
    shap_days: Mapped[list] = mapped_column(JSONB, default=list)
    similar: Mapped[list] = mapped_column(JSONB, default=list)
    bom_used: Mapped[bool] = mapped_column(Boolean, default=False)
    features: Mapped[dict] = mapped_column(JSONB, default=dict)

    quote: Mapped[Quote] = relationship(back_populates="predictions")
    model_version: Mapped[ModelVersion] = relationship()


class Code(Base):
    __tablename__ = "code"
    __table_args__ = (UniqueConstraint("group", "code"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    group: Mapped[str] = mapped_column(Text)  # industry / equipment_type
    code: Mapped[str] = mapped_column(Text)
    label: Mapped[str] = mapped_column(Text)
    sort: Mapped[int] = mapped_column(Integer, default=0)


class Setting(Base):
    __tablename__ = "setting"
    key: Mapped[str] = mapped_column(Text, primary_key=True)
    value: Mapped[dict | list | str | float | int | bool | None] = mapped_column(JSONB)


class ExpertFactor(Base):
    __tablename__ = "expert_factor"
    __table_args__ = (UniqueConstraint("target", "feature"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    target: Mapped[str] = mapped_column(Text)  # cost / days
    feature: Mapped[str] = mapped_column(Text)
    rank: Mapped[int] = mapped_column(Integer)
