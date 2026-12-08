"""트랜잭션 안에서 적용하는 추가 스키마 변경."""

from collections.abc import Callable
from dataclasses import dataclass

from sqlalchemy import Connection, Engine, Table, inspect, select, text

from app.db.models import Base, LEGACY_TABLES
from app.db.workspace_models import (
    Question, Decision, Recommendation, AlarmEvent, EquipmentObservation, FatPrecheck, MasterCode, MaterialSubstitute, MaterialUsage, ProcessResult, QualityStandard,
    KpiDefinition, KpiTarget, NotificationRule, WorkspaceSettings, WorkCondition, WorkPlan, WorkStandard, WorkspaceSchemaVersion,
)

_LOCK_KEY = 7260120501


@dataclass(frozen=True)
class Migration:
    version: int
    tables: tuple[Table, ...] = ()
    upgrade: Callable[[Connection], None] | None = None


def _fat_product(conn):
    if 'product_code' not in {c['name'] for c in inspect(conn).get_columns('fat_result')}:
        conn.execute(text('ALTER TABLE fat_result ADD COLUMN product_code TEXT'))


def _purchase_status(conn):
    if 'supplier' not in {column['name'] for column in inspect(conn).get_columns('goods_receipt')}:
        conn.execute(text('ALTER TABLE goods_receipt ADD COLUMN supplier TEXT'))
    conn.execute(text('UPDATE goods_receipt r SET supplier = o.supplier FROM purchase_order o '
                      'WHERE r.purchase_id = o.id AND r.supplier IS NULL'))
    columns = {column['name'] for column in inspect(conn).get_columns('purchase_order')}
    if 'status' not in columns:
        conn.execute(text("ALTER TABLE purchase_order ADD COLUMN status TEXT NOT NULL DEFAULT 'active'"))
    if 'version' not in columns:
        conn.execute(text('ALTER TABLE purchase_order ADD COLUMN version INTEGER NOT NULL DEFAULT 1'))


def _security_audit_details(conn):
    if 'details' not in {column['name'] for column in inspect(conn).get_columns('security_audit')}:
        conn.execute(text('ALTER TABLE security_audit ADD COLUMN details JSONB'))


def _decision_problem_type(conn):
    if 'problem_type' not in {column['name'] for column in inspect(conn).get_columns('agent_decision')}:
        conn.execute(text("ALTER TABLE agent_decision ADD COLUMN problem_type TEXT NOT NULL DEFAULT 'other'"))


# Append versions in order. Register new tables here and use upgrade callbacks
# with column inspection and explicit ALTER statements for existing tables.
MIGRATIONS = (
    Migration(1),
    Migration(2, (MasterCode.__table__, QualityStandard.__table__, WorkStandard.__table__)),
    Migration(3, (WorkPlan.__table__, ProcessResult.__table__, MaterialUsage.__table__, WorkCondition.__table__)),
    Migration(4, (EquipmentObservation.__table__, AlarmEvent.__table__, FatPrecheck.__table__), _fat_product),
    Migration(5, (MaterialSubstitute.__table__,), _purchase_status),
    Migration(6, (WorkspaceSettings.__table__, NotificationRule.__table__), _security_audit_details),
    Migration(7, (KpiDefinition.__table__, KpiTarget.__table__)),
    Migration(8, (Question.__table__, Decision.__table__, Recommendation.__table__)),
    Migration(9, upgrade=_decision_problem_type),
)


def apply_migrations(engine: Engine) -> None:
    versions = WorkspaceSchemaVersion.__table__
    expected = [migration.version for migration in MIGRATIONS]
    if expected != list(range(1, len(expected) + 1)):
        raise RuntimeError('스키마 마이그레이션 버전은 1부터 순차적으로 등록해야 합니다.')

    with engine.begin() as conn:
        if conn.dialect.name == 'postgresql':
            conn.execute(text('select pg_advisory_xact_lock(:key)'), {'key': _LOCK_KEY})
        versions.create(conn, checkfirst=True)
        applied = list(conn.scalars(select(versions.c.version).order_by(versions.c.version)))
        if applied != expected[:len(applied)]:
            raise RuntimeError('이 앱과 호환되지 않는 스키마 버전 기록입니다.')

        Base.metadata.create_all(conn, tables=LEGACY_TABLES)

        for migration in MIGRATIONS[len(applied):]:
            Base.metadata.create_all(conn, tables=migration.tables)
            if migration.upgrade is not None:
                migration.upgrade(conn)
            conn.execute(versions.insert().values(version=migration.version))
