from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import Column, Integer, MetaData, Table, delete, inspect, select, text

from app.db import migrations
from app.db.migrations import apply_migrations
from app.db.models import Project
from app.db.workspace_models import WorkspaceSchemaVersion


def test_workspace_migrations_preserve_legacy_projects_and_are_repeatable(engine):
    versions = WorkspaceSchemaVersion.__table__
    projects = Project.__table__
    values = {'project_code': 'VERSION-TEST', 'name': '기존 설비 프로젝트',
              'customer': '기존 거래처', 'industry': '식품'}
    with engine.begin() as conn:
        versions.drop(conn, checkfirst=True)
        project_id = conn.scalar(projects.insert().values(**values).returning(projects.c.id))
        before = conn.execute(select(projects).where(projects.c.id == project_id)).one()
    try:
        assert not inspect(engine).has_table(versions.name)
        with ThreadPoolExecutor(max_workers=2) as executor:
            list(executor.map(apply_migrations, [engine, engine]))
        with engine.connect() as conn:
            applied = conn.execute(select(versions).order_by(versions.c.version)).all()
            after = conn.execute(select(projects).where(projects.c.id == project_id)).one()
        assert before == after
        assert applied and len({row.version for row in applied}) == len(applied)
        assert all(row.applied_at.utcoffset() is not None for row in applied)

        apply_migrations(engine)
        with engine.connect() as conn:
            assert conn.execute(select(versions).order_by(versions.c.version)).all() == applied
    finally:
        with engine.begin() as conn:
            conn.execute(delete(projects).where(projects.c.id == project_id))


def test_failed_upgrade_rolls_back_its_ddl_and_version(engine, monkeypatch):
    table = Table('test_workspace_migration_table', MetaData(), Column('id', Integer, primary_key=True))
    versions = WorkspaceSchemaVersion.__table__
    next_version = len(migrations.MIGRATIONS) + 1

    def add_column(conn):
        if 'added' not in {column['name'] for column in inspect(conn).get_columns(table.name)}:
            conn.execute(text('ALTER TABLE test_workspace_migration_table ADD COLUMN added INTEGER'))

    def fail_after_ddl(conn):
        add_column(conn)
        raise RuntimeError('rollback test')

    prefix = migrations.MIGRATIONS
    monkeypatch.setattr(migrations, 'MIGRATIONS', prefix + (migrations.Migration(next_version, (table,), fail_after_ddl),))
    with pytest.raises(RuntimeError, match='rollback test'):
        apply_migrations(engine)
    assert not inspect(engine).has_table(table.name)
    with engine.connect() as conn:
        assert conn.scalar(select(versions.c.version).where(versions.c.version == next_version)) is None

    monkeypatch.setattr(migrations, 'MIGRATIONS', prefix + (migrations.Migration(next_version, (table,), add_column),))
    try:
        apply_migrations(engine)
        assert 'added' in {column['name'] for column in inspect(engine).get_columns(table.name)}
        with engine.connect() as conn:
            assert conn.scalar(select(versions.c.version).where(versions.c.version == next_version)) == next_version
    finally:
        with engine.begin() as conn:
            table.drop(conn, checkfirst=True)
            conn.execute(delete(versions).where(versions.c.version == next_version))


def test_v9_preserves_existing_decision_and_defaults_type(db):
    from app.db.workspace_models import Decision

    project = Project(project_code='DECISION-MIGRATION', name='기존', customer='고객', industry='식품')
    db.add(project)
    db.flush()
    row = Decision(project_id=project.id, recorded_by='작성자', issue='검토', options=[], evidence_ids=[],
                   selected_option='검토', rationale='기존 근거')
    db.add(row)
    db.flush()
    connection = db.connection()
    connection.execute(text('ALTER TABLE agent_decision DROP COLUMN problem_type'))
    migrate = next(m.upgrade for m in migrations.MIGRATIONS if m.version == 9)
    migrate(connection)
    migrate(connection)
    saved = connection.execute(select(Decision.issue, Decision.problem_type, Decision.rationale).where(
        Decision.id == row.id)).one()
    assert tuple(saved) == ('검토', 'other', '기존 근거')
