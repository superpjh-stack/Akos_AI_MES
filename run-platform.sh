#!/usr/bin/env bash
# React production build + FastAPI + PostgreSQL, same origin. No seeding or training.
set -euo pipefail
cd "$(dirname "$0")"
PORT="${UI_PORT:-8511}"
if [[ ! -x .venv/bin/python ]]; then uv sync --frozen; fi
.venv/bin/python - "$PORT" <<'PY'
import socket, sys
with socket.socket() as sock:
    try: sock.bind(('127.0.0.1', int(sys.argv[1])))
    except OSError: raise SystemExit(f'포트 {sys.argv[1]} 사용 중: UI_PORT를 변경하세요')
PY
npm ci --prefix client --no-audit --no-fund
npm run build --prefix client
echo "ACOS React: http://127.0.0.1:${PORT} (API: 동일 주소 /api)"
exec .venv/bin/python -m app.local_runtime --port "$PORT" "$@"
