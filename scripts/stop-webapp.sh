#!/bin/zsh
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PID_FILE="$PROJECT_DIR/.run/server.pid"

if [ ! -f "$PID_FILE" ]; then
  echo "No saved Strava Dashboard server PID found."
  exit 0
fi

PID="$(cat "$PID_FILE")"
if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
  kill "$PID"
  echo "Stopped Strava Dashboard (PID $PID)."
else
  echo "Saved PID $PID is not running."
fi

rm -f "$PID_FILE"
