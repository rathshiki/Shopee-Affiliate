#!/usr/bin/env bash
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")"

echo "========================================"
echo "  Affiliate Video Studio (macOS)"
echo "========================================"

if [ ! -d ".venv" ]; then
  echo "[Setup] Creating Python virtual environment (.venv)..."
  python3 -m venv .venv
  .venv/bin/pip install --upgrade pip
  .venv/bin/pip install -r backend/requirements.txt
fi

if [ ! -d "frontend/node_modules" ]; then
  echo "[Setup] Installing Frontend packages..."
  (cd frontend && npm install)
fi

if [ ! -f ".env" ]; then
  echo "[Notice] Creating .env from .env.example (please set GEMINI_API_KEY and DATA_DIR)"
  cp .env.example .env
fi

# If already running, just open the browser
if curl --max-time 2 -sf http://127.0.0.1:8000/health >/dev/null 2>&1 && curl --max-time 2 -sf http://localhost:3000 >/dev/null 2>&1; then
  echo "[Info] Affiliate Video Studio is already running! Opening http://localhost:3000 ..."
  open "http://localhost:3000"
  exit 0
fi

# Auto-open browser once Frontend (:3000) is ready
PARENT_PID=$$
(
  for _ in $(seq 1 60); do
    kill -0 "$PARENT_PID" 2>/dev/null || exit 0
    if curl --max-time 2 -sf http://localhost:3000 >/dev/null 2>&1; then
      open "http://localhost:3000"
      break
    fi
    sleep 1
  done
) &

echo "[Info] Starting Backend (:8000) & Frontend (:3000)..."
echo "[Tip]  Press Ctrl+C or close this Terminal window to stop before switching to Windows."
exec ./start.sh
