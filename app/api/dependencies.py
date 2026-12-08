"""기존 견적과 플랫폼 라우터가 공유하는 요청 트랜잭션."""
from sqlalchemy.orm import sessionmaker
from app.db.session import get_engine


def get_db():
    session = sessionmaker(get_engine(), expire_on_commit=False)()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()
