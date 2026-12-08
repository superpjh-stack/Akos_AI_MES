"""Durable PostgreSQL extraction queue, bounded subprocess and restart recovery."""
import asyncio
import json
import argparse
import signal
import uuid
import logging
import sys
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session
from app import config
from app.db.session import get_engine
from app.db.models import DocumentRun, DocumentVersion, DocumentElement, DocumentWorker

from app.documents import storage

log = logging.getLogger(__name__)


def claim_job():
    now = datetime.now(timezone.utc)
    with Session(get_engine()) as db, db.begin():
        # A worker killed mid-job leaves a lease; allow recovery after five minutes.
        stale = db.scalars(select(DocumentRun).where(DocumentRun.status == 'running', DocumentRun.started_at < now - timedelta(minutes=5)).with_for_update(skip_locked=True)).all()
        for job in stale:
            job.status = 'failed'; job.completed_at = now; job.error = '처리 작업이 중단되었습니다. 재처리를 요청하세요.'
        job = db.scalar(select(DocumentRun).where(DocumentRun.status == 'queued').order_by(DocumentRun.id).with_for_update(skip_locked=True).limit(1))
        if job is None:
            return None
        v = db.get(DocumentVersion, job.version_id)
        job.status = 'running'; job.started_at = now
        return job.id, storage.reference(db,v), v.extension, v.sha256, v.byte_size


def finish_job(job_id, result):
    with Session(get_engine()) as db, db.begin():
        job = db.get(DocumentRun, job_id, with_for_update=True)
        if job is None or job.status != 'running':
            return
        job.completed_at = datetime.now(timezone.utc)
        if result.get('error'):
            job.status = 'failed'; job.error = result['error'][:2000]
            return
        job.status = 'ready'; job.warnings = result['warnings']
        job.parser_version = result.get('parser_version', job.parser_version)
        for i, item in enumerate(result['elements'], 1):
            db.add(DocumentElement(project_id=job.project_id, run_id=job.id, ordinal=i, kind=item['kind'], location=item['location'], original_text=item['text'], is_synthetic=job.is_synthetic))


async def process_one():
    job = await asyncio.to_thread(claim_job)
    if job is None:
        return False
    job_id, ref, ext, digest, size = job
    path = None
    proc = None
    try:
        transfer = asyncio.create_task(asyncio.to_thread(storage.materialize, ref, digest, size))
        try:
            path = await asyncio.shield(transfer)
        except asyncio.CancelledError:
            # to_thread cannot be cancelled; collect and remove its eventual file.
            try:
                path = await transfer
            finally:
                if path:
                    path.unlink(missing_ok=True)
            raise
        proc = await asyncio.create_subprocess_exec(sys.executable, '-m', 'app.documents.extract', str(path), ext,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL, cwd=str(config.ROOT))
        output, _ = await asyncio.wait_for(proc.communicate(), timeout=240)
        result = json.loads(output) if proc.returncode == 0 else {'error': '추출 프로세스가 종료되었습니다. 파일을 확인하세요.'}
        await asyncio.to_thread(finish_job, job_id, result)
    except asyncio.CancelledError:
        if proc and proc.returncode is None:
            proc.kill(); await proc.wait()
        await asyncio.to_thread(finish_job, job_id, {'error': '서버 종료로 중단되었습니다. 재처리를 요청하세요.'})
        raise
    except Exception:
        if proc and proc.returncode is None:
            proc.kill(); await proc.wait()
        await asyncio.to_thread(finish_job, job_id, {'error': '추출 시간 초과 또는 처리 실패. 원본은 보관됩니다. 파일을 확인하고 재처리하세요.'})
    finally:
        if path:
            path.unlink(missing_ok=True)
    return True


def heartbeat(worker_id, remove=False):
    from sqlalchemy.dialects.postgresql import insert
    now = datetime.now(timezone.utc)
    with Session(get_engine()) as db, db.begin():
        if remove:
            from sqlalchemy import delete
            db.execute(delete(DocumentWorker).where(DocumentWorker.id == worker_id))
        else:
            db.execute(insert(DocumentWorker).values(id=worker_id, heartbeat_at=now)
                .on_conflict_do_update(index_elements=['id'], set_={'heartbeat_at':now}))


async def run_worker():
    worker_id = uuid.uuid4().hex
    try:
        while True:
            try:
                await asyncio.to_thread(heartbeat, worker_id)
                if not await process_one():
                    await asyncio.sleep(2)
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception('Document worker failed; queued jobs remain durable')
                await asyncio.sleep(5)
    finally:
        await asyncio.to_thread(heartbeat, worker_id, True)


async def serve():
    task = asyncio.create_task(run_worker())
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, task.cancel)
    try:
        await task
    except asyncio.CancelledError:
        pass


def main():
    parser = argparse.ArgumentParser(description='ACOS independent document worker')
    parser.add_argument('--once', action='store_true', help='Process at most one queued job')
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    asyncio.run(process_one() if args.once else serve())


if __name__ == '__main__':
    main()
