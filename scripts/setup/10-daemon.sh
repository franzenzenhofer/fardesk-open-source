#!/usr/bin/env bash
# Installs the daemon on one machine of FARDESK_MACHINES and writes the settings of fardesk.env into that machine's
# config.json: owned.allowBypass, coordinator (where it runs: the hub, or every machine when there is no hub), push.content,
# hub.enabled and bind.port (FARDESK_PORT: the config of each daemon is the one place that holds its port, the other steps read it from fardesk.env only to write it).
# The Claude Code hooks are installed only with --approve-hooks; without it the diff is shown and the script stops.
# Other Claude homes on the machine (CLAUDE_CONFIG_DIR) are listed; --add-homes adds them to claudeHomes.
# Every remote step is checked: a failed ssh, jq or restart is a PROBLEM and the run fails.
# Usage: bash scripts/setup/10-daemon.sh <machine name> [--approve-hooks] [--add-homes] [--check]
set -uo pipefail
. "$(dirname "$0")/../lib/setup-common.sh"
setup_init "$@"

NAME=""
for arg in ${ARGS[@]+"${ARGS[@]}"}; do
  case "$arg" in
    --approve-hooks) APPROVE_HOOKS=1 ;;
    --add-homes) ADD_HOMES=1 ;;
    --*) die "unknown option $arg (usage: 10-daemon.sh <machine name> [--approve-hooks] [--add-homes] [--check])" ;;
    *) NAME="$arg" ;;
  esac
done
[[ -n "$NAME" ]] || die "usage: 10-daemon.sh <machine name> [--approve-hooks] [--add-homes] [--check]"
fardesk_require FARDESK_BUNDLE_PREFIX FARDESK_MACHINES FARDESK_PORT || exit 1
TARGET="$(machine_target "$NAME")" || exit 1
DAEMON_RUN=(fardeskd "$TARGET")
SCOPE="$NAME: "
IS_HUB=false
[[ "${FARDESK_HUB:-}" == "$NAME" ]] && IS_HUB=true

# Every setting is validated here, in the main shell: a die inside $(...) would end only that subshell.
require_choice() { # variable name, default, allowed...
  local name="$1" value="${!1:-$2}" allowed
  shift 2
  for allowed in "$@"; do [[ "$value" == "$allowed" ]] && return 0; done
  die "$name must be one of: $*; got \"$value\""
}
require_choice FARDESK_ALLOW_BYPASS false true false
require_choice FARDESK_COORDINATOR "" "" true false
require_choice FARDESK_COORDINATOR_FULL_TOOLS true true false
require_choice FARDESK_PUSH_CONTENT generic generic full
fardesk_valid_port "$FARDESK_PORT" || die "FARDESK_PORT must be a port number (1 to 65535), got \"$FARDESK_PORT\""
ALLOW_BYPASS="${FARDESK_ALLOW_BYPASS:-false}"
PUSH_CONTENT="${FARDESK_PUSH_CONTENT:-generic}"
# There is always one Coordinator: the daemon runs it on the hub, or on each machine when there is no hub. There an empty
# FARDESK_COORDINATOR leaves coordinator.enabled out of config.json (null here: the daemon's default, on, with every
# tool: FARDESK_COORDINATOR_FULL_TOOLS defaults to true, owner 2026-12-08), false turns it off, true turns it on and lets it name chats. A member writes false, as before: its hub runs it.
COORDINATOR=false
FULL_TOOLS=false
if [[ "$IS_HUB" == "true" || -z "${FARDESK_HUB:-}" ]]; then
  COORDINATOR="${FARDESK_COORDINATOR:-null}"
  FULL_TOOLS="${FARDESK_COORDINATOR_FULL_TOOLS:-true}"
fi

CONFIG_FILTER='.owned.allowBypass = $bypass | .coordinator.enabled = $coordinator | (if $coordinator == null then del(.coordinator.enabled) else . end) | .coordinator.fullTools = $fullTools | .push.content = $content | .hub.enabled = $hub | .bind.port = $port'
CONFIG_SHOW='{allowBypass: .owned.allowBypass, coordinatorEnabled: .coordinator.enabled, pushContent: .push.content, hubEnabled: .hub.enabled, port: .bind.port}'

# What this machine's config.json should say, as JSON.
wanted() {
  jq -nc --argjson bypass "$ALLOW_BYPASS" --argjson coordinator "$COORDINATOR" --argjson fullTools "$FULL_TOOLS" \
    --arg content "$PUSH_CONTENT" --argjson hub "$IS_HUB" --argjson port "$FARDESK_PORT" \
    '{allowBypass: $bypass, coordinatorEnabled: $coordinator, fullTools: $fullTools, pushContent: $content, hubEnabled: $hub, port: $port}'
}

current() {
  on_machine "$TARGET" "jq -c '{allowBypass: (.owned.allowBypass // false), coordinatorEnabled: .coordinator.enabled, fullTools: (if .coordinator.fullTools == null then true else .coordinator.fullTools end), pushContent: (.push.content // \"generic\"), hubEnabled: (.hub.enabled // false), port: (.bind.port // null)}' $MACHINE_CONFIG"
}

# deploy/set-config.sh on the machine: backup, rewrite, restart (detached, one helper for every script that restarts the daemon).
apply_config() {
  FARDESK_CONFIG_BACKUP=1 fardesk_run_helper "$TARGET" set-config.sh "$CONFIG_FILTER" "$CONFIG_SHOW" \
    --argjson bypass "$ALLOW_BYPASS" --argjson coordinator "$COORDINATOR" --argjson fullTools "$FULL_TOOLS" \
    --arg content "$PUSH_CONTENT" --argjson hub "$IS_HUB" --argjson port "$FARDESK_PORT" > /dev/null \
    || { problem "$NAME: writing config.json and restarting the daemon failed"; return; }
  changed "$NAME: config.json updated (backup config.json.bak-<time> next to it), daemon restarted"
}

sync_config() {
  local want have
  want="$(wanted)"
  have="$(current)" || { problem "$NAME: no config.json yet (run this script without --check first)"; return; }
  if [[ "$(jq -S . <<< "$want")" == "$(jq -S . <<< "$have")" ]]; then ok "$NAME: config.json has $want"; return; fi
  if [[ "$CHECK_ONLY" -eq 1 ]]; then would "$NAME: config.json has $have, fardesk.env wants $want"; return; fi
  apply_config
}

if [[ "$CHECK_ONLY" -eq 0 ]]; then
  FARDESK_SKIP_HOOKS=1 bash "$REPO_ROOT/deploy/deploy.sh" "$TARGET" "$NAME" || die "deploy to $NAME failed"
  changed "$NAME: daemon deployed"
fi
sync_config
setup_hooks_step
setup_homes_step
setup_finish
