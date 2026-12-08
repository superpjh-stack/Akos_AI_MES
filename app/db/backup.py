"""PostgreSQL snapshot backup and non-overwriting restore verification.

python -m app.db.backup backup
python -m app.db.backup verify BACKUP_DIRECTORY --database NEW_DATABASE_NAME
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
from datetime import datetime, UTC

from sqlalchemy import inspect, text
from sqlalchemy.engine import make_url

from app import config
from app.db.session import make_engine


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def pg_env(url):
    parsed = make_url(url)
    if parsed.get_backend_name() != 'postgresql':
        raise ValueError('PostgreSQL is required.')
    env = dict(os.environ)
    env['PGDATABASE'] = parsed.database or ''
    for key, value in [('PGHOST', parsed.host), ('PGPORT', parsed.port), ('PGUSER', parsed.username), ('PGPASSWORD', parsed.password)]:
        if value is not None:
            env[key] = str(value)
    return env


def counts(conn):
    quote = conn.dialect.identifier_preparer.quote
    return {table: conn.execute(text(f'SELECT count(*) FROM public.{quote(table)}')).scalar_one()
            for table in sorted(inspect(conn).get_table_names(schema='public'))}


def backup(root=None):
    if config.DOCUMENT_STORAGE != 'local':
        raise RuntimeError('This backup supports local document storage only; S3 needs a separate versioned backup.')
    if not shutil.which('pg_dump'):
        raise RuntimeError('pg_dump is required. Install a PostgreSQL client matching the server version.')
    root = Path(root or os.environ.get('ACOS_BACKUP_DIR', config.ROOT / 'backups')).resolve()
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    folder = root / datetime.now(UTC).strftime('%Y%m%dT%H%M%S.%fZ')
    folder.mkdir(mode=0o700)
    engine = make_engine()
    try:
        with engine.connect().execution_options(isolation_level='REPEATABLE READ') as conn, conn.begin():
            conn.execute(text('SET TRANSACTION READ ONLY'))
            snapshot = conn.execute(text('SELECT pg_export_snapshot()')).scalar_one()
            table_counts = counts(conn)
            subprocess.run(['pg_dump', '--format=custom', '--no-owner', '--no-acl',
                            f'--snapshot={snapshot}', '--file', str(folder / 'database.dump')],
                           env=pg_env(config.DATABASE_URL), check=True, capture_output=True)
            for name, source in [('documents', config.DOCUMENT_DIR), ('models', config.MODEL_DIR)]:
                if Path(source).exists():
                    shutil.copytree(source, folder / name)
            files = {str(p.relative_to(folder)): digest(p) for p in sorted(folder.rglob('*')) if p.is_file()}
            manifest = {'format': 1, 'created_at': datetime.now(UTC).isoformat(),
                        'database': engine.url.database, 'table_counts': table_counts, 'files': files,
                        'note': 'Stop uploads, model training and file writes during backup for cross-storage consistency.'}
            (folder / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
        return folder
    except Exception:
        # Never label a partial backup complete. Preserve files for diagnosis.
        (folder / 'INCOMPLETE').touch()
        raise
    finally:
        engine.dispose()


def verify(folder, database):
    folder = Path(folder).resolve()
    if (folder / 'INCOMPLETE').exists():
        raise ValueError('Incomplete backup cannot be restored.')
    manifest = json.loads((folder / 'manifest.json').read_text())
    for name, expected in manifest['files'].items():
        path = (folder / name).resolve()
        if not path.is_relative_to(folder) or digest(path) != expected:
            raise ValueError(f'Backup file integrity failed: {name}')
    if not shutil.which('pg_restore'):
        raise RuntimeError('pg_restore is required.')
    target = make_url(config.DATABASE_URL)
    if not database or database in (target.database, 'postgres', 'template0', 'template1'):
        raise ValueError('Choose a NEW database; active and system databases are protected.')
    admin = make_engine(target.set(database='postgres'))
    try:
        with admin.connect().execution_options(isolation_level='AUTOCOMMIT') as conn:
            # CREATE DATABASE fails if the name exists: never drop/clean an existing DB.
            quoted = conn.dialect.identifier_preparer.quote(database)
            conn.execute(text(f'CREATE DATABASE {quoted}'))
    finally:
        admin.dispose()
    restored = make_engine(target.set(database=database))
    try:
        subprocess.run(['pg_restore', '--exit-on-error', '--single-transaction', '--no-owner', '--no-acl',
                        '--dbname', database, str(folder / 'database.dump')],
                       env=pg_env(target.set(database=database)), check=True, capture_output=True)
        with restored.connect() as conn:
            actual = counts(conn)
        if actual != manifest['table_counts']:
            raise RuntimeError('Restored row counts differ from the snapshot.')
        return {'database': database, 'tables': len(actual), 'rows': sum(actual.values()),
                'files_verified': len(manifest['files']), 'status': 'verified',
                'note': 'Restored verification DB retained; live DB and live files were not modified.'}
    finally:
        restored.dispose()


def backup_before_start():
    """Back up an existing DB before startup migrations; never silently skip failure."""
    if os.environ.get('ACOS_BACKUP_ON_START', '1') == '0':
        return
    target = make_url(config.DATABASE_URL)
    admin = make_engine(target.set(database='postgres'))
    try:
        with admin.connect() as conn:
            exists = conn.execute(text('SELECT 1 FROM pg_database WHERE datname=:name'),
                                  {'name': target.database}).scalar()
    finally:
        admin.dispose()
    if exists:
        print(f'시작 전 PostgreSQL 백업 완료: {backup()}', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    create = commands.add_parser('backup')
    create.add_argument('--directory')
    restore = commands.add_parser('verify')
    restore.add_argument('folder')
    restore.add_argument('--database', required=True)
    args = parser.parse_args()
    if args.command == 'backup':
        print(json.dumps({'backup': str(backup(args.directory))}, ensure_ascii=False))
    else:
        print(json.dumps(verify(args.folder, args.database), ensure_ascii=False))


if __name__ == '__main__':
    main()
