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


@pytest.fixture
def client(db, tmp_path, monkeypatch):
    """테스트 DB 세션을 쓰는 API 클라이언트. 모델 파일은 임시 폴더에 둔다."""
    from fastapi.testclient import TestClient

    from app.api.main import app, get_db
    from app.ml import predict

    monkeypatch.setattr(config, "MODEL_DIR", tmp_path)
    predict._bundles.clear()
    app.dependency_overrides[get_db] = lambda: db
    yield TestClient(app)  # with 없이 써서 startup(개발 DB 초기화)을 돌리지 않는다
    app.dependency_overrides.clear()
