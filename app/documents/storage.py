"""Private, immutable blob storage. Legacy objects remain local across backend switches."""
from contextlib import contextmanager
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path, PurePosixPath
import base64
import hashlib
import io
import logging
import os
import tempfile

from sqlalchemy import event, select
from sqlalchemy.orm import Session
from app import config
from app.db.models import DocumentBlob
from app.services.quotes import QuoteError

CHUNK = 1024 * 1024
MAX_BYTES = 20 * CHUNK  # Ingestion transport limit; not a claim of 10TB readiness.
log = logging.getLogger(__name__)


@dataclass(frozen=True)
class BlobRef:
    key: str
    backend: str = 'local'
    bucket: str | None = None
    object_version: str | None = None


def local_path(key):
    parts = PurePosixPath(key)
    if not key or parts.is_absolute() or '..' in parts.parts or '\\' in key:
        raise ValueError('잘못된 저장소 키입니다.')
    root = config.DOCUMENT_DIR.resolve()
    path = (root / key).resolve()
    if not path.is_relative_to(root) or path == root:
        raise ValueError('저장소 범위를 벗어난 경로입니다.')
    return path


@lru_cache(maxsize=1)
def s3_client():
    import boto3
    from botocore.config import Config
    return boto3.client('s3', region_name=config.AWS_REGION, config=Config(
        retries={'total_max_attempts': 3, 'mode': 'standard'}, connect_timeout=5, read_timeout=30))


def put(key, content):
    if not content or len(content) > MAX_BYTES:
        raise ValueError('원본은 0바이트 초과, 20MB 이하여야 합니다.')
    if config.DOCUMENT_STORAGE == 'local':
        path = local_path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        # Exclusive create and owner-only permissions from the first byte.
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'wb') as f:
            try:
                f.write(content); f.flush(); os.fsync(f.fileno())
            except BaseException:
                path.unlink(missing_ok=True)
                raise
        return BlobRef(key)
    if config.DOCUMENT_STORAGE != 's3':
        raise ValueError('지원하지 않는 저장소 설정입니다.')
    if not config.S3_BUCKET or not config.S3_KMS_KEY_ID:
        raise ValueError('S3 버킷과 KMS 키 설정이 필요합니다.')
    client = s3_client()
    if client.get_bucket_versioning(Bucket=config.S3_BUCKET).get('Status') != 'Enabled':
        raise ValueError('S3 버전 관리를 활성화한 버킷이 필요합니다.')
    # Deliberately bounded single PUT: persist the exact returned VersionId.
    result = client.put_object(Bucket=config.S3_BUCKET, Key=key, Body=io.BytesIO(content),
        ContentLength=len(content), ContentType='application/octet-stream',
        ServerSideEncryption='aws:kms', SSEKMSKeyId=config.S3_KMS_KEY_ID,
        ChecksumSHA256=base64.b64encode(hashlib.sha256(content).digest()).decode(), IfNoneMatch='*')
    if not result.get('VersionId') or result['VersionId'] == 'null':
        raise ValueError('S3 객체 버전 확인에 실패했습니다. 저장소 설정을 확인하세요.')
    return BlobRef(key, 's3', config.S3_BUCKET, result['VersionId'])


def remove(ref):
    if ref.backend == 'local':
        local_path(ref.key).unlink(missing_ok=True)
    elif ref.backend == 's3' and ref.bucket and ref.object_version:
        s3_client().delete_object(Bucket=ref.bucket, Key=ref.key, VersionId=ref.object_version)
    else:
        raise ValueError('저장소 위치 정보를 확인하세요.')


def attach(db, version, ref):
    db.info.setdefault('new_document_blobs', []).append(ref)
    db.add(DocumentBlob(project_id=version.project_id, version_id=version.id, backend=ref.backend,
        bucket=ref.bucket, object_version=ref.object_version, is_synthetic=version.is_synthetic))


@event.listens_for(Session, 'after_commit')
def committed(db):
    db.info.pop('new_document_blobs', None)


@event.listens_for(Session, 'after_rollback')
def rolled_back(db):
    for ref in db.info.pop('new_document_blobs', []):
        try:
            remove(ref)
        except Exception:
            # Do not mask the DB error. An orphan is private and needs reconciliation.
            log.exception('Failed to clean up uncommitted document blob')


def reference(db, version):
    row = db.scalar(select(DocumentBlob).where(DocumentBlob.version_id == version.id))
    return BlobRef(version.storage_key, row.backend, row.bucket, row.object_version) if row else BlobRef(version.storage_key)


def materialize(ref, digest, size):
    """Return a verified temporary snapshot; caller owns unlink. Memory is bounded."""
    if size <= 0 or size > MAX_BYTES:
        raise QuoteError('blob_size', '원본 크기가 처리 한도를 벗어났습니다.', 409)
    fd, name = tempfile.mkstemp(prefix='acos-document-')
    target = Path(name)
    try:
        with os.fdopen(fd, 'wb') as dest:
            if ref.backend == 'local':
                source = local_path(ref.key).open('rb')
            elif ref.backend == 's3' and ref.bucket and ref.object_version:
                source = s3_client().get_object(Bucket=ref.bucket, Key=ref.key, VersionId=ref.object_version)['Body']
            else:
                raise ValueError('저장소 위치 정보를 확인하세요.')
            try:
                total = 0; actual = hashlib.sha256()
                while block := source.read(CHUNK):
                    total += len(block)
                    if total > size:
                        raise QuoteError('blob_changed', '원본 크기가 일치하지 않습니다. 복구를 요청하세요.', 409)
                    actual.update(block); dest.write(block)
                if total != size or actual.hexdigest() != digest:
                    raise QuoteError('blob_changed', '원본 해시가 일치하지 않습니다. 복구를 요청하세요.', 409)
            finally:
                source.close()
        return target
    except BaseException as exc:
        target.unlink(missing_ok=True)
        if isinstance(exc, FileNotFoundError):
            raise QuoteError('blob_missing', '원본 파일이 없습니다. 관리자에게 복구를 요청하세요.', 409) from exc
        raise


@contextmanager
def verified(db, version):
    path = materialize(reference(db, version), version.sha256, version.byte_size)
    try:
        yield path
    finally:
        path.unlink(missing_ok=True)
