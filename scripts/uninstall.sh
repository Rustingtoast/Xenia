#!/usr/bin/env bash
# Removes an installed Xenia server (from scripts/get.sh / scripts/install.sh --server).
#
#   curl -fsSL https://raw.githubusercontent.com/Rustingtoast/Xenia/main/scripts/uninstall.sh | bash
#   scripts/uninstall.sh [--keep-data | --delete-data] [--dir PATH]
#
# It stops Xenia and removes its automatic start, then removes the app. Without a flag it asks whether
# to keep user data (accounts, contacts, settings, backups) so the one-line installer restores it, or to
# delete everything (clean uninstall). Written for bash 3.2 (macOS); everything runs in main(), called on
# the last line, so a partly downloaded script does nothing.

set -euo pipefail

MARKER="storage/.installed-by-get-sh"
REMEMBERED_DIR="$HOME/.config/xenia/install-dir"
SERVICE_NAME="xenia.service"
SYSTEMD_UNIT="$HOME/.config/systemd/user/$SERVICE_NAME"
LAUNCH_AGENT_LABEL="io.github.rustingtoast.xenia"
LAUNCH_AGENT="$HOME/Library/LaunchAgents/$LAUNCH_AGENT_LABEL.plist"
LAUNCH_DOMAIN="gui/$(id -u)"

usage() {
	cat <<'EOF'
Removes the installed Xenia server, stopping it and its automatic start.

  curl -fsSL https://raw.githubusercontent.com/Rustingtoast/Xenia/main/scripts/uninstall.sh | bash
  scripts/uninstall.sh [options]

  --keep-data     keep users, contacts, settings and backups in <dir>/storage for a reinstall
  --delete-data   clean uninstall: delete the app and all user data (asks for confirmation)
  --dir PATH      where Xenia is installed (default: ~/xenia, or the remembered install folder)

Without --keep-data or --delete-data, it asks whether user data should remain.
EOF
}

step() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
info() { printf '    %s\n' "$*"; }
fail() {
	printf '\n\033[31mError:\033[0m %s\n' "$*" >&2
	exit 1
}

# An absolute path, with a leading ~ expanded (bash doesn't expand it in --dir=~/...).
absolute_path() {
	local path="$1"
	case "$path" in
		"~") path="$HOME" ;;
		"~/"*) path="$HOME/${path#"~/"}" ;;
	esac
	case "$path" in
		/*) ;;
		*) path="$PWD/$path" ;;
	esac
	printf '%s' "${path%/}"
}

is_xenia_install() {
	local dir="$1"
	[ -f "$dir/$MARKER" ] && return 0
	if [ -f "$dir/package.json" ] && grep -q '"name"[[:space:]]*:[[:space:]]*"xenia"' "$dir/package.json" 2>/dev/null; then
		return 0
	fi
	return 1
}

systemd_available() {
	command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1
}

remove_autostart() {
	if [ "$(uname -s)" = Darwin ]; then
		if command -v launchctl >/dev/null 2>&1 && launchctl print "$LAUNCH_DOMAIN/$LAUNCH_AGENT_LABEL" >/dev/null 2>&1; then
			launchctl bootout "$LAUNCH_DOMAIN/$LAUNCH_AGENT_LABEL" >/dev/null 2>&1 || true
			local i
			for i in $(seq 1 60); do
				launchctl print "$LAUNCH_DOMAIN/$LAUNCH_AGENT_LABEL" >/dev/null 2>&1 || break
				sleep 0.5
			done
		fi
		rm -f "$LAUNCH_AGENT"
		return 0
	fi
	if systemd_available; then
		systemctl --user disable --now --quiet "$SERVICE_NAME" >/dev/null 2>&1 || true
		rm -f "$SYSTEMD_UNIT"
		systemctl --user daemon-reload >/dev/null 2>&1 || true
	else
		rm -f "$SYSTEMD_UNIT"
	fi
}

# Asks on the terminal (fd 3, so it also works through `curl … | bash`). Sets DATA_MODE to keep/delete.
prompt_data_mode() {
	if ! exec 3<>/dev/tty 2>/dev/null; then
		fail "No terminal to ask on. Pass --keep-data (keep accounts/contacts/settings/backups) or --delete-data (delete everything)."
	fi
	local answer=""
	printf 'Keep your Xenia user accounts, contacts, settings and backups so a reinstall restores them? [Y/n] ' >&3
	IFS= read -r answer <&3 || answer=""
	case "$answer" in
		'' | [Yy]*)
			DATA_MODE=keep
			;;
		[Nn]*)
			printf 'Delete Xenia and ALL users, contacts, settings and backups permanently? [y/N] ' >&3
			answer=""
			IFS= read -r answer <&3 || answer=""
			case "$answer" in
				[Yy]*)
					DATA_MODE=delete
					;;
				*)
					printf '\n' >&3
					info "Cancelled. Nothing was removed."
					exit 0
					;;
			esac
			;;
		*)
			printf '\n' >&3
			info "Cancelled. Nothing was removed."
			exit 0
			;;
	esac
	printf '\n' >&3
}

main() {
	local dir=""
	local data_mode=""
	while [ $# -gt 0 ]; do
		case "$1" in
			--dir)
				[ $# -ge 2 ] && [ -n "$2" ] || fail "--dir needs a value."
				dir="$(absolute_path "$2")"
				shift
				;;
			--dir=*)
				[ -n "${1#*=}" ] || fail "--dir needs a value."
				dir="$(absolute_path "${1#*=}")"
				;;
			--keep-data)
				[ -z "$data_mode" ] || [ "$data_mode" = keep ] || fail "--keep-data and --delete-data can't be combined."
				data_mode=keep
				;;
			--delete-data)
				[ -z "$data_mode" ] || [ "$data_mode" = delete ] || fail "--keep-data and --delete-data can't be combined."
				data_mode=delete
				;;
			-h | --help)
				usage
				return 0
				;;
			*) fail "Unknown option: $1 (see --help)" ;;
		esac
		shift
	done

	[ "$(id -u)" -ne 0 ] || fail "Run this as the user who installed Xenia, not as root (no sudo)."
	case "$(uname -s)" in
		Darwin | Linux) ;;
		*) fail "Unsupported system '$(uname -s)'. Use macOS or Linux." ;;
	esac

	if [ -z "$dir" ]; then
		dir="$HOME/xenia"
		if [ -f "$REMEMBERED_DIR" ]; then
			local remembered
			remembered="$(cat "$REMEMBERED_DIR" 2>/dev/null || true)"
			if [ -n "$remembered" ]; then dir="$remembered"; fi
		fi
	fi

	local exists=0 autostart=0
	if [ -d "$dir" ]; then
		is_xenia_install "$dir" || fail "$dir is not a Xenia installation. Refusing to remove it."
		exists=1
	elif [ -e "$dir" ]; then
		fail "$dir is not a Xenia installation. Refusing to remove it."
	fi
	if [ -f "$LAUNCH_AGENT" ] || [ -f "$SYSTEMD_UNIT" ]; then autostart=1; fi
	if [ "$exists" = 0 ] && [ "$autostart" = 0 ]; then
		info "No Xenia installation found in $dir."
		return 0
	fi

	if [ -z "$data_mode" ]; then
		prompt_data_mode
		data_mode="$DATA_MODE"
	fi

	step "Stopping Xenia and removing its automatic start"
	remove_autostart
	info "Stopped Xenia and removed its automatic start (if present)."

	if [ "$data_mode" = keep ]; then
		step "Removing the app, keeping your data"
		if [ "$exists" = 1 ]; then
			if [ -d "$dir/storage" ]; then
				local kept="${dir}.storage.$$"
				rm -rf "$kept"
				mv "$dir/storage" "$kept"
				rm -rf "$dir"
				mkdir -p "$dir"
				mv "$kept" "$dir/storage"
			else
				rm -rf "$dir"
				mkdir -p "$dir/storage"
			fi
			# An interrupted update or log is not user data.
			rm -rf "$dir/storage/update" "$dir/storage/xenia.log"
			mkdir -p "$dir/storage"
			: >"$dir/$MARKER"
			info "Removed the app from $dir."
			info "Kept accounts, contacts, settings and backups in $dir/storage."
		else
			info "No app folder at $dir; your stored data was left untouched."
		fi
		step "Done"
		info "Install Xenia again with the one-line installer:"
		info "  curl -fsSL https://raw.githubusercontent.com/Rustingtoast/Xenia/main/scripts/get.sh | bash"
		info "Your users, contacts and settings will be restored automatically."
	else
		step "Clean uninstall"
		if [ "$exists" = 1 ]; then
			rm -rf "$dir"
			info "Deleted $dir, including users, contacts, settings and backups."
		fi
		if [ -f "$REMEMBERED_DIR" ]; then
			local remembered
			remembered="$(cat "$REMEMBERED_DIR" 2>/dev/null || true)"
			if [ "$remembered" = "$dir" ]; then
				rm -f "$REMEMBERED_DIR"
				rmdir "$(dirname "$REMEMBERED_DIR")" 2>/dev/null || true
			fi
		fi
		step "Done"
	fi
	info "Shared tools (mise, Bun) were left untouched."
}

main "$@"
