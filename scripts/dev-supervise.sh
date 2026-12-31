#!/bin/bash
cd "$(dirname "$0")/.."
PORT=${PORT:-5173}
LOG=${LOG:-.logs/server-$PORT.log}
mkdir -p "$(dirname "$LOG")"
export PORT
export FOSSANTIR_ADMIN_USERNAME=${FOSSANTIR_ADMIN_USERNAME:-admin}
[ -z "${FOSSANTIR_ADMIN_PASSWORD:-}" ] && [ -s secrets/admin.pass ] && export FOSSANTIR_ADMIN_PASSWORD=$(cat secrets/admin.pass)
while :; do
  lsof -ti tcp:$PORT -sTCP:LISTEN | xargs kill -9 2>/dev/null
  echo "$(date +%T) starting on :$PORT" >> "$LOG"
  bun install --frozen-lockfile >> "$LOG" 2>&1 || bun install >> "$LOG" 2>&1
  bun run server/index.ts >> "$LOG" 2>&1
  echo "$(date +%T) exited $?, restarting" >> "$LOG"
  sleep 2
done
