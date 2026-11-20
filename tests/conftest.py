import pytest
from sqlalchemy.orm import Session

from app import config
from app.db.models import Base
from app.db.session import ensure_database, make_engine, seed_codes


@pytest.fixture(scope="session")
def engine():
    """테스트 전용 DB. 매 실행마다 표를 새로 만든다."""
    ensure_database(config.TEST_DATABASE_URL)
    engine = make_engine(config.TEST_DATABASE_URL)
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    with Session(engine) as s:
        seed_codes(s)
        s.commit()
    yield engine
    engine.dispose()


@pytest.fixture
def db(engine):
    """테스트마다 되돌려지는 세션."""
    conn = engine.connect()
    tx = conn.begin()
    session = Session(bind=conn, join_transaction_mode="create_savepoint", expire_on_commit=False)
    yield session
    session.close()
    tx.rollback()
    conn.close()
