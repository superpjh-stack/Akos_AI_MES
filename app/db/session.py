"""DB 접속과 초기화."""

from contextlib import contextmanager

from sqlalchemy import create_engine, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session, sessionmaker

from app import config
from app.db.models import Base, Code


def ensure_database(url: str) -> bool:
    """DB가 없으면 만든다. 새로 만들었으면 True."""
    target = make_url(url)
    admin = create_engine(target.set(database="postgres"), isolation_level="AUTOCOMMIT")
    try:
        with admin.connect() as conn:
            exists = conn.execute(text("select 1 from pg_database where datname = :n"), {"n": target.database}).scalar()
            if not exists:
                conn.execute(text(f'create database "{target.database}"'))
            return not exists
    finally:
        admin.dispose()


def make_engine(url: str | None = None):
    return create_engine(url or config.DATABASE_URL, pool_pre_ping=True)


def seed_codes(session: Session) -> None:
    existing = {(c.group, c.code) for c in session.scalars(select(Code))}
    for group, values in (("industry", config.INDUSTRIES), ("equipment_type", config.EQUIPMENT_TYPES)):
        for i, v in enumerate(values):
            if (group, v) not in existing:
                session.add(Code(group=group, code=v, label=v, sort=i))


def init_db(url: str | None = None):
    """DB와 표를 만들고 분류 목록을 넣는다. 여러 번 불러도 된다."""
    url = url or config.DATABASE_URL
    ensure_database(url)
    engine = make_engine(url)
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        seed_codes(session)
        session.commit()
    return engine


_engine = None
_factory = None


def get_engine():
    global _engine, _factory
    if _engine is None:
        _engine = make_engine()
        _factory = sessionmaker(_engine, expire_on_commit=False)
    return _engine


@contextmanager
def session_scope():
    get_engine()
    session = _factory()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


if __name__ == "__main__":
    engine = init_db()
    print(f"준비됨: {engine.url.render_as_string(hide_password=True)}, 표 {len(Base.metadata.tables)}개")
