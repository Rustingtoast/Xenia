#!/usr/bin/env bash
# Runs the Xenia server set up by `scripts/install.sh --server`, with the settings in storage/server.env.
# The automatic start (systemd on Linux, launchd on macOS) runs this; you can also run it yourself.
# If an in-app update was downloaded (storage/update/ready), it is swapped in here, on restart.
set -euo pipefail

cd "$(dirname "$0")/.."
SERVER_ENV="storage/server.env"
[ -f "$SERVER_ENV" ] || {
	echo "No $SERVER_ENV: set up the server first with scripts/install.sh --server" >&2
	exit 1
}

# Every setting becomes an environment variable for the server (PORT, HOST, DATABASE_PATH, XENIA_SECRET, ...).
# KEY=value lines, the value taken literally (no quoting needed, nothing expanded): paths with spaces work.
while IFS= read -r line || [ -n "$line" ]; do
	case "$line" in '' | '#'*) continue ;; esac
	key="${line%%=*}"
	[ "$key" != "$line" ] || continue
	case "$key" in '' | [0-9]* | *[!A-Za-z0-9_]*) continue ;; esac
	value="${line#*=}"
	case "$value" in \"*\" | \'*\') value="${value:1:${#value}-2}" ;; esac
	export "$key=$value"
done <"$SERVER_ENV"

# mise runs the Bun version pinned in mise.toml. The installer saves the mise it used (MISE): a service's
# short PATH may not find it. The usual install places are the fallback.
MISE_BIN=""
for mise in "${MISE:-}" "$(command -v mise 2>/dev/null || true)" "$HOME/.local/bin/mise" /opt/homebrew/bin/mise /usr/local/bin/mise /usr/bin/mise; do
	if [ -n "$mise" ] && [ -x "$mise" ]; then
		MISE_BIN="$mise"
		break
	fi
done
if [ -z "$MISE_BIN" ]; then
	echo "mise not found: run scripts/install.sh --server again." >&2
	exit 1
fi

# Applies an update downloaded by the app's updater. The old build stays in place until this point; the
# database is backed up before migrating and restored if the migration fails (then the old build starts).
apply_pending_update() {
	local ready="storage/update/ready"
	local metadata="storage/update/pending.json"
	[ -f "$metadata" ] || return 0
	if [ ! -f "$ready/build/index.js" ] || [ ! -f "$ready/update-tools.js" ]; then
		echo "Ignoring incomplete update files in $ready." >&2
		rm -rf "$ready" "$metadata"
		return 0
	fi

	echo "Applying downloaded update..." >&2
	local backup=""
	if [ -n "${DATABASE_PATH:-}" ] && [ -f "$DATABASE_PATH" ]; then
		mkdir -p storage/backups
		backup="storage/backups/xenia-$(date +%Y%m%d-%H%M%S).sqlite3"
		if ! "$MISE_BIN" exec -- bun "$ready/update-tools.js" backup "$DATABASE_PATH" "$backup"; then
			echo "Couldn't back up the database; keeping the current version." >&2
			rm -rf "$ready" "$metadata"
			return 0
		fi
	fi

	rm -rf build.old
	if [ -d build ]; then mv build build.old; fi
	mv "$ready/build" build
	if ! "$MISE_BIN" exec -- bun "$ready/update-tools.js" migrate; then
		echo "Database update failed; restoring the previous version." >&2
		rm -rf build
		if [ -d build.old ]; then mv build.old build; fi
		if [ -n "$backup" ] && [ -f "$backup" ] && [ -n "${DATABASE_PATH:-}" ]; then
			rm -f "$DATABASE_PATH-wal" "$DATABASE_PATH-shm"
			cp "$backup" "$DATABASE_PATH"
		fi
		rm -rf "$ready" "$metadata"
		return 0
	fi
	rm -rf "$ready" "$metadata"
	echo "Update applied.${backup:+ Database backup: $backup}" >&2
}

apply_pending_update

[ -f build/index.js ] || {
	echo "No build/: run scripts/install.sh --server to build the app." >&2
	exit 1
}

# The server uses this to find scripts/restart.sh when it updates itself.
export XENIA_APP_DIR="$PWD"
exec "$MISE_BIN" exec -- bun ./build
