#!/bin/zsh
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
RUN_DIR="$PROJECT_DIR/.run"
DATA_DIR="$PROJECT_DIR/local-data"
PORT="${PORT:-4312}"
URL="http://localhost:${PORT}"
PID_FILE="$RUN_DIR/server.pid"
LOG_FILE="$RUN_DIR/server.log"

mkdir -p "$RUN_DIR" "$DATA_DIR"
cd "$PROJECT_DIR"

export STRAVA_DASHBOARD_DATA_DIR="$DATA_DIR"
export PORT

if [ ! -d node_modules ]; then
  echo "Installing dependencies..."
  npm install
fi

if [ -f "$PID_FILE" ]; then
  OLD_PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [ -n "${OLD_PID}" ] && kill -0 "$OLD_PID" 2>/dev/null; then
    echo "Strava Dashboard is already running at $URL"
    open "$URL"
    exit 0
  else
    rm -f "$PID_FILE"
  fi
fi

nohup npm run web > "$LOG_FILE" 2>&1 &
SERVER_PID=$!
echo "$SERVER_PID" > "$PID_FILE"

for _ in {1..30}; do
  if curl -fsS "$URL/health" >/dev/null 2>&1; then
    echo "Strava Dashboard is ready at $URL"
    open "$URL"
    exit 0
  fi
  sleep 1
done

echo "Server started but did not answer /health in time. Check $LOG_FILE"
open "$URL"
