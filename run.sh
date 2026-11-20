#!/bin/bash
# 한 번에 띄우기: 준비 작업 → API(8000) → 화면(8501). Ctrl+C로 둘 다 끈다.
set -e
cd "$(dirname "$0")"
API_PORT="${API_PORT:-8000}"
UI_PORT="${UI_PORT:-8501}"
export ACOS_API_URL="http://localhost:${API_PORT}/api"

if [ ! -x .venv/bin/python ]; then
  echo "가상환경을 만듭니다 (uv sync)…"
  uv sync
fi
.venv/bin/python -m scripts.setup_data

.venv/bin/uvicorn app.api.main:app --port "$API_PORT" --log-level warning &
API_PID=$!
trap 'kill $API_PID 2>/dev/null' EXIT INT TERM
for _ in $(seq 1 40); do
  curl -s "http://localhost:${API_PORT}/api/health" >/dev/null 2>&1 && break
  sleep 0.5
done
echo "API   http://localhost:${API_PORT}/docs"
echo "화면  http://localhost:${UI_PORT}"
# 로그인이 없으므로 이 컴퓨터에서만 접속되게 한다. 다른 컴퓨터에서 보려면 UI_ADDRESS=0.0.0.0 으로 띄우되 사내망에서만 쓴다.
.venv/bin/streamlit run app/ui/main.py --server.address "${UI_ADDRESS:-localhost}" --server.port "$UI_PORT" --browser.gatherUsageStats false "$@"
