#!/bin/sh
# Start VayuPath on this computer, then open http://127.0.0.1:8000
set -e
cd "$(dirname "$0")"
if ! command -v uv >/dev/null 2>&1; then
  echo "This needs uv. Install it with: brew install uv"
  exit 1
fi
if [ ! -f frontend/dist/index.html ]; then
  command -v npm >/dev/null 2>&1 || { echo "Building the page needs Node. Install it with: brew install node"; exit 1; }
  (cd frontend && npm ci && npm run build)
fi
cd backend
exec uv run --no-dev python -m vayupath "${@:-serve}"
