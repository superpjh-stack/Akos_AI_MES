import json

import pytest

from app import config
from app.db.backup import digest, verify
from app.db.session import make_engine
from sqlalchemy.engine import make_url


def test_postgres_only():
    with pytest.raises(ValueError, match='requires PostgreSQL'):
        make_engine('sqlite:///:memory:')


def test_incomplete_or_changed_backup_is_rejected(tmp_path):
    (tmp_path / 'INCOMPLETE').touch()
    with pytest.raises(ValueError, match='Incomplete'):
        verify(tmp_path, 'unused')
    (tmp_path / 'INCOMPLETE').unlink()
    data = tmp_path / 'database.dump'
    data.write_bytes(b'backup')
    (tmp_path / 'manifest.json').write_text(json.dumps({'files': {'database.dump': digest(data)}}))
    data.write_bytes(b'changed')
    with pytest.raises(ValueError, match='integrity'):
        verify(tmp_path, 'unused')


def test_live_database_cannot_be_overwritten(tmp_path, monkeypatch):
    (tmp_path / 'manifest.json').write_text(json.dumps({'files': {}}))
    monkeypatch.setattr('app.db.backup.shutil.which', lambda _: '/tool')
    with pytest.raises(ValueError, match='NEW database'):
        verify(tmp_path, make_url(config.DATABASE_URL).database)
