#!/usr/bin/env bash
# Sourced by the deploy scripts, on this computer and on the target machines (it is copied with them, see
# fardesk_ship_helpers). The one place that knows: where the daemon config is, how it is rewritten, the name of the
# service unit and how the daemon is restarted. Only definitions at the top level, nothing runs on sourcing, so the
# file can also be fed to `bash -s` over ssh (deploy/set-hub-peers.sh does).
#
#   . "$(dirname "$0")/fardesk-config.sh"
#   fardesk_config_apply '.peers = $peers' '.peers' --argjson peers "$PEERS_JSON"

FARDESK_DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-.}")" && pwd)"
FARDESK_SERVICE_UNIT="fardeskd.service"
FARDESK_CONFIG_REL=".config/fardesk/config.json"
# The remote shell expands the tilde: this is the config path as an ssh command line spells it.
FARDESK_REMOTE_CONFIG="~/$FARDESK_CONFIG_REL"
FARDESK_REMOTE_HELPER_DIR=".config/fardesk/deploy"
# What a remote step needs next to its own script (the restart runs detached, see deploy/detach.sh).
FARDESK_HELPER_FILES=(fardesk-config.sh detach.sh detach.mjs with-result.sh restart-service.sh)
# The config keys the hub link writes with set-config.sh (scripts/setup/20-link-hub.sh): the peer list on the hub (a
# JSON array of {name,url}, every url http on a tailnet address) and, on a member, the hub's tailnet address, from
# which alone (and from the member itself) its master token counts. And the names of the hub's stand-ins.
# shellcheck disable=SC2016
FARDESK_PEERS_FILTER='.peers = $peers'
# shellcheck disable=SC2016
FARDESK_HUB_ADDRESS_FILTER='.hubAddress = $address'
# shellcheck disable=SC2016
FARDESK_STAND_INS_FILTER='.hub.standIns = $names'

# fardesk_config_path: the daemon config of this user; FARDESK_CONFIG overrides it everywhere.
fardesk_config_path() {
  printf '%s\n' "${FARDESK_CONFIG:-$HOME/$FARDESK_CONFIG_REL}"
}

# fardesk_service_path [PATH] [HOME]: the PATH the installer writes into the service (launchd plist, systemd unit): the
# given PATH (default: this shell's) kept as it is, with HOME/.local/bin (default: the user's) added at the end when it
# is missing. Claude Code's native installer, Codex's and pi's install scripts put the agent there, and installs before
# this one wrote a service PATH without it. The daemon looks the agents up itself; this PATH is for the tools an agent
# starts. An update runs the installer with the old service PATH, so it repairs an existing install. An empty PATH gets
# the system folders.
fardesk_service_path() {
  local service_path="${1-$PATH}" local_bin="${2:-$HOME}/.local/bin"
  [ -n "$service_path" ] || service_path="/usr/bin:/bin:/usr/sbin:/sbin"
  case ":$service_path:" in
    *":$local_bin:"*) printf '%s\n' "$service_path" ;;
    *) printf '%s\n' "$service_path:$local_bin" ;;
  esac
}

# fardesk_quote WORD...: the words, each quoted so that a remote shell reads them back unchanged.
fardesk_quote() {
  printf '%q ' "$@"
}

# fardesk_config_rewrite FILTER [jq options...]: rewrites the config in place, atomically: jq runs first, and only when
# it succeeded the result goes into a private file next to the config and is moved over it. A failed jq leaves the
# config untouched and no file behind. Secrets can come in through a jq option reading stdin (--slurpfile t /dev/stdin).
fardesk_config_rewrite() {
  local filter="$1" config result temporary
  shift
  config="$(fardesk_config_path)"
  [ -f "$config" ] || { echo "no daemon config at $config: install the daemon first" >&2; return 1; }
  result="$(jq "$@" "$filter" "$config")" || return 1
  temporary="$config.new.$$"
  (umask 077 && printf '%s\n' "$result" > "$temporary") || return 1
  chmod 600 "$temporary" && mv "$temporary" "$config"
}

# fardesk_config_backup: a copy next to the config when FARDESK_CONFIG_BACKUP=1.
fardesk_config_backup() {
  [ "${FARDESK_CONFIG_BACKUP:-0}" = "1" ] || return 0
  local config
  config="$(fardesk_config_path)"
  cp -p "$config" "$config.bak-$(date +%Y%m%d-%H%M%S)"
}

# fardesk_restart_daemon: restarts the service detached. The caller may be a Claude session the daemon started: it dies
# with the daemon, so the restart must not run in its tree (deploy/detach.sh). macOS needs FARDESK_LABEL
# (<bundle prefix>.fardeskd, deploy/restart-service.sh checks it); Linux needs no label.
fardesk_restart_daemon() {
  local node="${FARDESK_NODE:-$(command -v node || true)}" log_dir="$HOME/.local/state/fardesk/logs"
  [ -n "$node" ] || { echo "node is not on PATH: the restart runs detached through it" >&2; return 1; }
  mkdir -p "$log_dir" && chmod 700 "$log_dir"
  # shellcheck source=detach.sh
  . "$FARDESK_DEPLOY_DIR/detach.sh"
  run_detached "$node" 60 "$log_dir/restart.log" /bin/bash "$FARDESK_DEPLOY_DIR/restart-service.sh"
}

# fardesk_status_answers TEXT: true when TEXT, the whole output of a `fardeskd status`, says the daemon answers. The
# caller keeps the output in a variable first: piped into `grep -q`, the reader stops at the first match and the status
# command can fail on the closed pipe, which pipefail reads as "no answer".
fardesk_status_answers() {
  [[ "$1" == *"daemon: answers"* ]]
}

# fardesk_status_version TEXT: the version the RUNNING daemon answered with (the "daemon version:" line of a status),
# empty when the status names none.
fardesk_status_version() {
  local line
  while IFS= read -r line; do
    [[ "$line" != "daemon version: "* ]] || { printf '%s\n' "${line#daemon version: }"; return 0; }
  done <<< "$1"
}

# fardesk_status_is_wanted TEXT: the daemon answers, and it is FARDESK_WANTED_VERSION when that is set.
fardesk_status_is_wanted() {
  fardesk_status_answers "$1" || return 1
  [ -z "$FARDESK_WANTED_VERSION" ] || [ "$(fardesk_status_version "$1")" = "$FARDESK_WANTED_VERSION" ]
}

# fardesk_wait_status SECONDS COMMAND [ARGS...]: runs COMMAND (a `fardeskd status`, local or over ssh) until
# fardesk_status_is_wanted, by the clock, for at most SECONDS. The last output is in FARDESK_LAST_STATUS and the time it
# took in FARDESK_WAITED. On a loaded machine one status call takes seconds, so a count of tries is no deadline (#247).
fardesk_wait_status() {
  local seconds="$1" started=$SECONDS
  shift
  while :; do
    FARDESK_LAST_STATUS="$("$@" 2>&1 || true)"
    FARDESK_WAITED=$((SECONDS - started))
    fardesk_status_is_wanted "$FARDESK_LAST_STATUS" && return 0
    [ "$FARDESK_WAITED" -lt "$seconds" ] || return 1
    sleep 1
  done
}

# fardesk_wait_answers SECONDS COMMAND [ARGS...]: waits for any daemon that answers (liveness).
fardesk_wait_answers() {
  FARDESK_WANTED_VERSION="" fardesk_wait_status "$@"
}

# fardesk_wait_version SECONDS VERSION COMMAND [ARGS...]: waits for the daemon of that version (an install: whatever
# answered before may still be the old one, #493).
fardesk_wait_version() {
  local seconds="$1" version="$2"
  shift 2
  FARDESK_WANTED_VERSION="$version" fardesk_wait_status "$seconds" "$@"
}

# fardesk_config_apply FILTER SHOW_FILTER [jq options...]: backup (when asked), rewrite, restart, print SHOW_FILTER of the new config.
fardesk_config_apply() {
  local filter="$1" show="$2"
  shift 2
  fardesk_config_backup || return 1
  fardesk_config_rewrite "$filter" "$@" || return 1
  fardesk_restart_daemon || return 1
  sleep 2
  jq -rc "$show" "$(fardesk_config_path)"
}

# fardesk_ship_helpers TARGET [SCRIPT...]: copies the library files (and the named deploy scripts) to a target machine,
# into ~/.config/fardesk/deploy. "local" needs nothing: the repository's own deploy folder is used.
fardesk_ship_helpers() {
  local target="$1" file sources=()
  shift
  [ "$target" != "local" ] || return 0
  for file in "${FARDESK_HELPER_FILES[@]}" "$@"; do sources+=("$FARDESK_DEPLOY_DIR/$file"); done
  ssh -o BatchMode=yes -o ConnectTimeout=10 "$target" "umask 077 && mkdir -p ~/$FARDESK_REMOTE_HELPER_DIR" || return 1
  scp -q "${sources[@]}" "$target:$FARDESK_REMOTE_HELPER_DIR/"
}

# fardesk_exec_helper TARGET SCRIPT [ARGS...]: runs a deploy script that is already there ("local": from this repository).
# The environment FARDESK_LABEL and FARDESK_CONFIG_BACKUP travels along; arguments are quoted for the remote shell.
fardesk_exec_helper() {
  local target="$1" script="$2" environment
  shift 2
  if [ "$target" = "local" ]; then
    bash "$FARDESK_DEPLOY_DIR/$script" "$@"
    return
  fi
  environment="FARDESK_LABEL=$(printf '%q' "${FARDESK_LABEL:-}") FARDESK_CONFIG_BACKUP=$(printf '%q' "${FARDESK_CONFIG_BACKUP:-0}")"
  ssh -o BatchMode=yes -o ConnectTimeout=10 "$target" "$environment bash -l ~/$FARDESK_REMOTE_HELPER_DIR/$script $(fardesk_quote "$@")"
}

# fardesk_run_helper TARGET SCRIPT [ARGS...]: ships the helpers and the script, then runs it.
fardesk_run_helper() {
  local target="$1" script="$2"
  fardesk_ship_helpers "$target" "$script" || return 1
  fardesk_exec_helper "$@"
}
