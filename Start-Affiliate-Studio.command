#!/usr/bin/env bash
set -euo pipefail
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

exec ./start.sh
