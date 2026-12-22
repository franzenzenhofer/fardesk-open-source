#!/usr/bin/env bash
# Runs ON the target machine, inside the unpacked release directory.
# Usage: FARDESK_LABEL=<bundle prefix>.fardeskd bash install-local.sh <machine-name>   (deploy.sh sets the label; macOS needs it, Linux does not)
# Idempotent: installs dependencies into a staging folder and swaps them in only when that worked, writes the config on
# first install, installs the service (launchd on macOS, a systemd user unit with linger on Linux), merges the
# Claude Code hooks (with a backup) and restarts the daemon.
set -euo pipefail
umask 077

MACHINE_NAME="${1:?usage: install-local.sh <machine-name>}"
# A privately installed signed Node (deploy/install-signed-node.sh) wins: firewalled Macs need it. Version order, so v22.12 beats v22.9.
SIGNED_NODE="$(
  export PATH="${PATH:-/usr/bin:/bin}"
  ls -d "$HOME"/.local/share/fardeskd-node/node-v*/bin/node 2>/dev/null | sort -V | tail -1 || true
)"
NODE_BIN="${FARDESK_NODE:-${SIGNED_NODE:-$(command -v node || true)}}"
[ -n "$NODE_BIN" ] || { echo "node is not on PATH: install Node or set FARDESK_NODE to its executable" >&2; exit 1; }
INSTALL_DIR="$(cd "$(dirname "$0")" && pwd)"
. "$INSTALL_DIR/deploy/fardesk-config.sh"
. "$INSTALL_DIR/deploy/delete-scratch.sh"
LOG_DIR="$HOME/.local/state/fardesk/logs"
LABEL="${FARDESK_LABEL:-}"
STAMP="$(date +%Y%m%d-%H%M%S)"
[ "$(uname -s)" != "Darwin" ] || [ -n "$LABEL" ] || { echo "set FARDESK_LABEL to the launchd label of the daemon (<bundle prefix>.fardeskd); deploy/deploy.sh does it" >&2; exit 1; }
xml_escape() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
unit_escape() {
  case "$2" in
    EXEC_DIR | NODE) printf '%s' "$1" | sed -e 's/%/%%/g' -e 's/[\\"]/\\&/g' -e 's/\$/$$/g' ;;
    PATH | LABEL) printf '%s' "$1" | sed -e 's/%/%%/g' -e 's/[\\"]/\\&/g' ;;
    *) printf '%s' "$1" | sed -e 's/%/%%/g' ;;
  esac
}

# render TEMPLATE ESCAPE_FUNCTION: fills the placeholders; every value is escaped for the file format first. The service
# PATH is this PATH plus ~/.local/bin (fardesk_service_path), also on an update, which repairs an older install.
render() {
  local template="$1" escape="$2" pair value args=()
  for pair in "NODE=$NODE_BIN" "INSTALL_DIR=$INSTALL_DIR" "EXEC_DIR=$INSTALL_DIR" "LOG_DIR=$LOG_DIR" "PATH=$(fardesk_service_path)" "HOME=$HOME" "LABEL=$LABEL"; do
    value="$("$escape" "${pair#*=}" "${pair%%=*}" | sed -e 's/[\\&|]/\\&/g')"
    args+=(-e "s|__${pair%%=*}__|$value|g")
  done
  sed "${args[@]}" "$template"
}

# The replaced dependencies go into the install's own trash folder; only the newest set stays there for a rollback.
# The npm staging folder is scratch and is deleted. Names the install may delete (deploy/delete-scratch.sh):
STAGING_NAME="node_modules.staging"
PREVIOUS_NAME="node_modules.previous"
STAGING_PATTERN="$STAGING_NAME*"
PREVIOUS_TRASH_PATTERN="$PREVIOUS_NAME-*"
TRASH_DIR="$INSTALL_DIR/trash"

move_to_trash() {
  [ -e "$1" ] || return 0
  mkdir -p "$TRASH_DIR"
  mv "$1" "$TRASH_DIR/$(basename "$1")-$STAMP-$$"
}


# npm ci runs in a staging folder: a failed run leaves the live node_modules as it was. The old folder stays as
# node_modules.previous until the new daemon answers (retire_previous_dependencies).
install_dependencies() {
  local staging="$INSTALL_DIR/$STAGING_NAME"
  delete_scratch "$INSTALL_DIR" "$staging" "$STAGING_NAME"
  move_to_trash "$INSTALL_DIR/$PREVIOUS_NAME"
  mkdir "$staging"
  cp "$INSTALL_DIR/package.json" "$INSTALL_DIR/package-lock.json" "$staging/"
  # --omit=optional leaves out the Agent SDK's bundled Claude Code binaries (about 160 MB per platform): the daemon
  # always hands the SDK the Claude Code it found itself (pathToClaudeCodeExecutable). optionalDeps.test.ts keeps the
  # optional set to exactly those packages, and the release gate runs the daemon tests without them.
  (cd "$staging" && npm ci --omit=dev --omit=optional --no-audit --no-fund)
  [ -d "$staging/node_modules" ] || { echo "npm ci wrote no node_modules in $staging" >&2; exit 1; }
  if [ -d "$INSTALL_DIR/node_modules" ]; then mv "$INSTALL_DIR/node_modules" "$INSTALL_DIR/node_modules.previous"; fi
  mv "$staging/node_modules" "$INSTALL_DIR/node_modules"
  delete_scratch "$INSTALL_DIR" "$staging" "$STAGING_NAME"
}

# Once the new daemon answers: the replaced dependencies move to trash, every older set in trash is deleted (exactly the
# newest one stays for a rollback), and staging folders earlier versions left in trash are deleted.
retire_previous_dependencies() {
  local entry newest=""
  move_to_trash "$INSTALL_DIR/$PREVIOUS_NAME"
  shopt -s nullglob
  local previous=("$TRASH_DIR"/$PREVIOUS_TRASH_PATTERN) staged=("$TRASH_DIR"/$STAGING_PATTERN)
  shopt -u nullglob
  [ "${#previous[@]}" -eq 0 ] || newest="${previous[${#previous[@]} - 1]}"
  for entry in ${previous[@]+"${previous[@]}"}; do
    [ "$entry" = "$newest" ] || delete_scratch "$INSTALL_DIR" "$entry" "$PREVIOUS_TRASH_PATTERN"
  done
  for entry in ${staged[@]+"${staged[@]}"}; do
    delete_scratch "$INSTALL_DIR" "$entry" "$STAGING_PATTERN"
  done
  sweep_trash_folder "$INSTALL_DIR" "$PREVIOUS_TRASH_PATTERN"
}

ensure_config() {
  if [ ! -f "$(fardesk_config_path)" ]; then
    "$NODE_BIN" "$INSTALL_DIR/dist/main.js" init --name "$MACHINE_NAME"
  fi
}

# `fardeskd` on PATH: a small sh script that runs the CLI with the same node the service uses. Rewritten on every install.
install_launcher() {
  local bin_dir="$HOME/.local/bin" launcher="$HOME/.local/bin/fardeskd"
  mkdir -p "$bin_dir"
  printf '#!/bin/sh\nexec "%s" "%s/dist/main.js" "$@"\n' "$NODE_BIN" "$INSTALL_DIR" > "$launcher"
  chmod 755 "$launcher"
  case ":$PATH:" in
    *":$bin_dir:"*) ;;
    *) echo "fardeskd installed at $launcher, but $bin_dir is not on PATH: add it to your shell profile" ;;
  esac
}

install_launchd() {
  local plist="$HOME/Library/LaunchAgents/$LABEL.plist" next previous=""
  next="$plist.new"
  mkdir -p "$HOME/Library/LaunchAgents"
  render "$INSTALL_DIR/deploy/fardeskd.plist.template" xml_escape > "$next"
  # An invalid plist never goes live: the old one stays in place and the old job keeps running.
  plutil -lint "$next" > /dev/null || { echo "the rendered launchd plist is not valid: $next" >&2; exit 1; }
  if [ -f "$plist" ]; then
    previous="$plist.previous"
    cp -p "$plist" "$previous"
  fi
  mv "$next" "$plist"
  # The swap stops the running daemon. Run inline, it would also end a caller the daemon started (a Claude session
  # running this install) between bootout and bootstrap, and the agent would stay unloaded. So it runs detached and
  # always ends loaded and running (deploy/swap-launchd.sh, which puts the previous plist back when the new one does
  # not load); here we only wait for its answer.
  . "$INSTALL_DIR/deploy/detach.sh"
  # The swap ends by its own deadline; the wait here is that deadline plus a margin, so a slow swap is never reported as
  # failed while it still runs (#247).
  export FARDESK_SWAP_DEADLINE="${FARDESK_SWAP_DEADLINE:-150}"
  run_detached "$NODE_BIN" "$((FARDESK_SWAP_DEADLINE + 60))" "$LOG_DIR/swap.log" /bin/bash "$INSTALL_DIR/deploy/swap-launchd.sh" "$plist" "$LABEL" "$previous"
}

# A user unit stops at logout unless the user lingers: on a headless box that would be the end of the daemon.
enable_linger() {
  local user
  user="$(id -un)" || { echo "warning: could not find the user to enable linger" >&2; return; }
  if ! loginctl enable-linger "$user" || ! loginctl show-user "$user" --property=Linger | grep -qx 'Linger=yes'; then
    printf 'warning: linger could not be enabled for %s. The daemon can stop at logout. Run: loginctl enable-linger %q\n' "$user" "$user" >&2
  fi
}

install_systemd() {
  local unit_dir="$HOME/.config/systemd/user"
  mkdir -p "$unit_dir"
  render "$INSTALL_DIR/deploy/fardeskd.service.template" unit_escape > "$unit_dir/$FARDESK_SERVICE_UNIT"
  systemctl --user daemon-reload
  systemctl --user enable "$FARDESK_SERVICE_UNIT"
  FARDESK_NODE="$NODE_BIN" fardesk_restart_daemon
  enable_linger
}

mkdir -p "$LOG_DIR"
chmod 700 "$LOG_DIR"
for log in "$LOG_DIR/fardeskd.out.log" "$LOG_DIR/fardeskd.err.log"; do
  touch "$log"
  chmod 600 "$log"
done
install_dependencies
ensure_config
install_launcher
# The skill tells every coding agent here what Fardesk is and how to ask it. Before the restart below, which can end the
# caller, and never a reason to fail: without it the daemon works, and `fardeskd status` names it as missing.
"$NODE_BIN" "$INSTALL_DIR/dist/main.js" install-skill || echo "warning: the Fardesk skill is not in every skills folder (see above): run fardeskd install-skill" >&2
case "$(uname -s)" in
  Darwin) install_launchd ;;
  Linux) install_systemd ;;
  *) echo "unsupported OS: $(uname -s)" >&2; exit 1 ;;
esac
if [ "${FARDESK_SKIP_HOOKS:-}" = "1" ]; then
  echo "install-hooks skipped (FARDESK_SKIP_HOOKS=1)"
else
  "$NODE_BIN" "$INSTALL_DIR/dist/main.js" install-hooks
fi
# The install is only done when the daemon of this package answers; a silent failure here once left a machine offline,
# and the old daemon answering on the same port once counted (#493). The wait is a deadline by the clock
# (fardesk_wait_version), FARDESK_ANSWER_WAIT seconds, 90 unless set (#247).
why_not_installed() {
  local running
  fardesk_status_answers "$FARDESK_LAST_STATUS" || { echo "the daemon does not answer"; return; }
  running="$(fardesk_status_version "$FARDESK_LAST_STATUS")"
  [ -n "$running" ] || { echo "the daemon answers but its status names no version, so it cannot be told apart from the daemon before $EXPECTED_VERSION,"; return; }
  echo "the running daemon is version $running, not the installed $EXPECTED_VERSION,"
}
ANSWER_WAIT="${FARDESK_ANSWER_WAIT:-90}"
EXPECTED_VERSION="$("$NODE_BIN" -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).version' "$INSTALL_DIR/package.json")"
if ! fardesk_wait_version "$ANSWER_WAIT" "$EXPECTED_VERSION" "$NODE_BIN" "$INSTALL_DIR/dist/main.js" status; then
  echo "$FARDESK_LAST_STATUS"
  echo "$(why_not_installed) $ANSWER_WAIT s after the install: look at 'fardeskd status' and at $LOG_DIR/fardeskd.err.log (the previous dependencies are kept in $INSTALL_DIR/node_modules.previous)" >&2
  exit 1
fi
STATUS="$FARDESK_LAST_STATUS"
echo "the daemon answered $FARDESK_WAITED s after the install"
retire_previous_dependencies
echo "$STATUS"
