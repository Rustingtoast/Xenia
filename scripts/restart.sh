#!/usr/bin/env bash
# Restarts a manually started Xenia after an in-app update: stops the old process (its PID is passed by
# the server), then runs scripts/start.sh, which swaps in the downloaded build. Used only when Xenia is
# not running under systemd/launchd; this script is started with nohup, so it survives the old process.
set -euo pipefail

OLD_PID="${1:-}"
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"

# Let the server finish sending its "restarting" response.
sleep 0.5

if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then
	kill -TERM "$OLD_PID" 2>/dev/null || true
	for _ in $(seq 1 40); do
		kill -0 "$OLD_PID" 2>/dev/null || break
		sleep 0.25
	done
	kill -0 "$OLD_PID" 2>/dev/null && kill -KILL "$OLD_PID" 2>/dev/null || true
fi

cd "$APP_DIR"
exec "$APP_DIR/scripts/start.sh"
