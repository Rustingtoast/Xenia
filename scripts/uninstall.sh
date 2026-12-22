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
  --delete-data   clean uninstall: delete the app and all user data (non-interactive, no extra prompt)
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
	if [ "$path" != "/" ]; then path="${path%/}"; fi
	printf '%s' "$path"
}

# Refuse targets whose removal would take the home folder or the filesystem with it.
refuse_unsafe_target() {
	local dir="$1" home_real="$HOME"
	if [ -d "$HOME" ]; then home_real="$(cd "$HOME" && pwd -P)"; fi
	case "$dir" in
		'' | '/') fail "Refusing to remove '$dir'." ;;
	esac
	if [ "$dir" = "$HOME" ] || [ "$dir" = "$home_real" ]; then
		fail "Refusing to remove your home folder ($dir)."
	fi
	case "$HOME/" in
		"$dir"/*) fail "Refusing to remove $dir: it contains your home folder." ;;
	esac
	case "$home_real/" in
		"$dir"/*) fail "Refusing to remove $dir: it contains your home folder." ;;
	esac
}

# A custom DATABASE_PATH outside the install folder is not deleted by a clean uninstall (it may be
# shared or on another disk); return it so the script can tell the user where it is.
external_database() {
	local dir="$1" original_dir="$2" db=""
	[ -f "$dir/storage/server.env" ] || return 0
	db="$(sed -n 's/^DATABASE_PATH=//p' "$dir/storage/server.env" 2>/dev/null | tail -n 1)"
	[ -n "$db" ] || return 0
	case "$db" in
		/*) ;;
		*) db="$dir/$db" ;;
	esac
	case "$db" in
		"$dir"/* | "$original_dir"/*) return 0 ;;
	esac
	if [ -e "$db" ]; then printf '%s' "$db"; fi
}

systemd_quote() {
	printf '"%s"' "$(printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/%/%%/g')"
}

xml_escape() {
	printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'
}

# Only the install folder itself counts: a development git clone (no installer marker) must never be
# mistaken for a server installation and deleted.
is_xenia_install() {
	local dir="$1"
	[ -f "$dir/$MARKER" ] && return 0
	if [ -d "$dir/.git" ] || [ -e "$dir/.git" ]; then return 1; fi
	if [ -f "$dir/package.json" ] && grep -q '"name"[[:space:]]*:[[:space:]]*"xenia"' "$dir/package.json" 2>/dev/null; then
		return 0
	fi
	return 1
}

systemd_available() {
	command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1
}

# Whether the installed automatic start runs one of these folders' scripts/start.sh (not another Xenia
# install). Takes both the resolved and the originally typed path: symlinks (/var → /private/var) differ.
autostart_is_ours() {
	local dir start_script
	for dir in "$@"; do
		start_script="$dir/scripts/start.sh"
		if [ "$(uname -s)" = Darwin ]; then
			if grep -qF "<string>$(xml_escape "$start_script")</string>" "$LAUNCH_AGENT" 2>/dev/null; then return 0; fi
		else
			if grep -qF "ExecStart=$(systemd_quote "$start_script")" "$SYSTEMD_UNIT" 2>/dev/null; then return 0; fi
		fi
	done
	return 1
}

remove_autostart() {
	local dir="$1"
	local original_dir="$2"
	if [ "$(uname -s)" = Darwin ]; then
		if [ ! -f "$LAUNCH_AGENT" ]; then return 0; fi
		if ! autostart_is_ours "$dir" "$original_dir"; then
			info "Leaving $LAUNCH_AGENT alone: it belongs to another Xenia folder."
			return 0
		fi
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
	if [ ! -f "$SYSTEMD_UNIT" ]; then return 0; fi
	if ! autostart_is_ours "$dir" "$original_dir"; then
		info "Leaving $SYSTEMD_UNIT alone: it belongs to another Xenia folder."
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

server_port() {
	local dir="$1" port
	port="$(sed -n 's/^PORT=//p' "$dir/storage/server.env" 2>/dev/null | tail -n 1)"
	[ -n "$port" ] || port=3000
	printf '%s' "$port"
}

# A manually started Xenia (not under systemd/launchd) may still be serving after the autostart is gone.
# Deleting its database underneath it could corrupt the WAL, so refuse and let the user stop it first.
server_still_running() {
	local dir="$1"
	[ -f "$dir/storage/server.env" ] || return 1
	command -v curl >/dev/null 2>&1 || return 1
	curl -fsS -o /dev/null --max-time 2 "http://127.0.0.1:$(server_port "$dir")/up" 2>/dev/null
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
	local original_dir="$dir"
	if [ -d "$dir" ]; then
		# Follow symlinks so we remove/keep the real install, not just a link to it.
		dir="$(cd "$dir" && pwd -P)"
	fi
	refuse_unsafe_target "$dir"

	local exists=0 autostart=0
	if [ -d "$dir" ]; then
		if ! is_xenia_install "$dir"; then
			if [ -d "$dir/.git" ] || [ -e "$dir/.git" ]; then
				fail "$dir is a development clone (no installer marker), not a server installation. Refusing to remove it."
			fi
			fail "$dir is not a Xenia installation. Refusing to remove it."
		fi
		exists=1
	elif [ -e "$dir" ]; then
		fail "$dir is not a Xenia installation. Refusing to remove it."
	fi
	if autostart_is_ours "$dir" "$original_dir"; then autostart=1; fi
	if [ "$exists" = 0 ] && [ "$autostart" = 0 ]; then
		info "No Xenia installation found in $dir."
		return 0
	fi

	if [ -z "$data_mode" ]; then
		prompt_data_mode
		data_mode="$DATA_MODE"
	fi

	step "Stopping Xenia and removing its automatic start"
	remove_autostart "$dir" "$original_dir"
	if server_still_running "$dir"; then
		fail "Xenia is still running at http://127.0.0.1:$(server_port "$dir") (it was started manually). Stop it first, then run this again. Your app files and data are untouched."
	fi
	info "Stopped Xenia and removed its automatic start (if present)."

	if [ "$data_mode" = keep ]; then
		step "Removing the app, keeping your data"
		if [ "$exists" = 1 ]; then
			# Remove everything except storage in place: no rename/move of the data, so a crash can't
			# leave the database stranded in a temp folder.
			local entry
			for entry in "$dir"/* "$dir"/.[!.]* "$dir"/..?*; do
				[ -e "$entry" ] || [ -L "$entry" ] || continue
				if [ "${entry##*/}" = storage ]; then continue; fi
				rm -rf "$entry"
			done
			mkdir -p "$dir/storage"
			# An interrupted update or log is not user data.
			rm -rf "$dir/storage/update" "$dir/storage/xenia.log"
			chmod 700 "$dir/storage"
			: >"$dir/$MARKER"
			info "Removed the app from $dir."
			info "Kept accounts, contacts, settings and backups in $dir/storage."
		else
			info "No app folder at $dir; your stored data was left untouched."
		fi
		step "Done"
		info "Install Xenia again with the one-line installer:"
		info "  curl -fsSL https://raw.githubusercontent.com/Rustingtoast/Xenia/main/scripts/get.sh | bash"
		info "Your users, contacts and settings will be restored by the installer."
	else
		step "Clean uninstall"
		local external_db=""
		if [ "$exists" = 1 ]; then
			external_db="$(external_database "$dir" "$original_dir")"
			rm -rf "$dir"
			if [ "$original_dir" != "$dir" ] && [ -L "$original_dir" ]; then rm -f "$original_dir"; fi
			if [ -n "$external_db" ]; then
				info "Deleted $dir (the app, settings and backups inside it)."
			else
				info "Deleted $dir, including users, contacts, settings and backups."
			fi
			if [ -n "$external_db" ]; then
				info "Your database is outside $dir: $external_db"
				info "It was left untouched. Delete it yourself if you no longer need those contacts."
			fi
		fi
		if [ -f "$REMEMBERED_DIR" ]; then
			local remembered
			remembered="$(cat "$REMEMBERED_DIR" 2>/dev/null || true)"
			if [ "$remembered" = "$original_dir" ] || [ "$remembered" = "$dir" ]; then
				rm -f "$REMEMBERED_DIR"
				rmdir "$(dirname "$REMEMBERED_DIR")" 2>/dev/null || true
			fi
		fi
		step "Done"
	fi
	info "Shared tools (mise, Bun) were left untouched."
}

main "$@"
