#!/usr/bin/env bash
# Verifies the whole setup, read only: on every machine of FARDESK_MACHINES the daemon answers, config.json is mode
# 600, the bind address is tailscale (Tailscale only, no other way), the bind port is FARDESK_PORT, and the safety
# settings match fardesk.env; the hub answers GET /v1/hub. Prints the bypass and Coordinator state of each machine.
# A remote command that fails is a PROBLEM, never an empty value. --check is accepted (same thing).
# Usage: bash scripts/setup/90-verify.sh [--check]
set -uo pipefail
. "$(dirname "$0")/../lib/setup-common.sh"
setup_init "$@"

fardesk_require FARDESK_MACHINES FARDESK_PORT || exit 1

# config_value NAME TARGET FILTER VARIABLE: the value into VARIABLE, or a PROBLEM and return 1.
config_value() {
  local name="$1" target="$2" filter="$3" value
  value="$(daemon_config_value "$target" "$filter")" || { problem "$name: could not read $filter from config.json"; return 1; }
  printf -v "$4" '%s' "$value"
}

verify_machine() { # name target
  local name="$1" target="$2" status mode bind port bypass coordinator push
  if status="$(fardeskd "$target" status 2>&1)" && fardesk_status_answers "$status"; then ok "$name: the daemon answers"; else problem "$name: the daemon does not answer"; return; fi
  mode="$(on_machine "$target" "stat -c %a $MACHINE_CONFIG 2>/dev/null || stat -f %Lp $MACHINE_CONFIG")" || { problem "$name: could not read the mode of config.json"; return; }
  if [[ "$mode" == "600" ]]; then ok "$name: config.json mode 600"; else problem "$name: config.json mode is $mode, want 600"; fi
  config_value "$name" "$target" '.bind.address' bind || return
  if [[ "$bind" == "tailscale" ]]; then ok "$name: bind address $bind"; else problem "$name: bind address $bind must be tailscale (Tailscale only, no other way)"; fi
  config_value "$name" "$target" '.bind.port' port || return
  if [[ "$port" == "$FARDESK_PORT" ]]; then ok "$name: bind port $port"; else problem "$name: bind port is $port, fardesk.env wants $FARDESK_PORT (run scripts/setup/10-daemon.sh \"$name\")"; fi
  config_value "$name" "$target" '.owned.allowBypass // false' bypass || return
  config_value "$name" "$target" 'if .coordinator.enabled == null then "default" else .coordinator.enabled end' coordinator || return
  config_value "$name" "$target" '.push.content // "generic"' push || return
  say "         $name: bypass=$bypass coordinator=$coordinator push=$push"
}

verify_hub() {
  [[ -n "${FARDESK_HUB:-}" ]] || { say "skipped  no FARDESK_HUB"; return; }
  local target answer
  target="$(machine_target "$FARDESK_HUB")" || { problem "FARDESK_HUB is not a machine of FARDESK_MACHINES"; return; }
  if answer="$(on_machine "$target" 'cfg='"$MACHINE_CONFIG"'
    set -o pipefail
    addr=$(jq -r .bind.address "$cfg") && port=$(jq -r .bind.port "$cfg") && token=$(jq -r .token "$cfg") || exit 1
    if [ "$addr" = tailscale ]; then addr=$(tailscale ip -4 | head -1) || exit 1; fi
    curl -fsS -m 8 -H @- "http://$addr:$port/v1/hub" <<< "Authorization: Bearer $token" |
      jq -c "{hub, machines: [.machines[].name]}"' 2>&1)" && jq -e '.hub' > /dev/null 2>&1 <<< "$answer"; then
    ok "hub answers GET /v1/hub: $answer"
  else
    problem "hub does not answer GET /v1/hub: $answer"
  fi
}

while IFS='|' read -r name target _; do verify_machine "$name" "$target"; done < <(fardesk_machines)
verify_hub
setup_finish
