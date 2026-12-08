"""One local URL, two supervised processes. No external resources or seeding."""
import argparse
import os
import signal
import subprocess
import sys
import time
from app.db.session import init_db
from app.db.backup import backup_before_start


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--port',type=int,default=8511)
    args, extra=parser.parse_known_args()
    backup_before_start()
    init_db()
    env=os.environ | {'ACOS_AUTO_INIT_DB':'0','ACOS_EMBEDDED_WORKER':'0'}
    children=[]
    stopping=False
    def stop(*_):
        nonlocal stopping
        stopping=True
    signal.signal(signal.SIGTERM,stop);signal.signal(signal.SIGINT,stop)
    try:
        children.append(subprocess.Popen([sys.executable,'-m','uvicorn','app.web:app','--host','127.0.0.1','--port',str(args.port),*extra],env=env))
        children.append(subprocess.Popen([sys.executable,'-m','app.documents.worker'],env=env))
        while not stopping and all(p.poll() is None for p in children):
            time.sleep(.5)
    finally:
        for child in children:
            if child.poll() is None:child.terminate()
        for child in children:
            try:child.wait(timeout=15)
            except subprocess.TimeoutExpired:child.kill();child.wait()
    if not stopping:
        raise SystemExit('웹 또는 워커가 종료되어 로컬 실행을 중지했습니다.')


if __name__=='__main__':
    main()
