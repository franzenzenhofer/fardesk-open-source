#!/usr/bin/env bash
# Links the other machines to the hub: writes `peers` (name and URL of every other machine) into the hub's
# config.json, gives the hub the peer tokens (deploy/set-hub-peers.sh) and names its stand-ins (FARDESK_STAND_INS).
# Does nothing without FARDESK_HUB.
# Usage: bash scripts/setup/20-link-hub.sh [--check]
set -uo pipefail
. "$(dirname "$0")/../lib/setup-common.sh"
setup_init "$@"

fardesk_require FARDESK_MACHINES FARDESK_PORT || exit 1
if [[ -z "${FARDESK_HUB:-}" ]]; then say "no FARDESK_HUB: the phone pairs with each machine, nothing to link"; setup_finish; exit 0; fi
HUB_TARGET="$(machine_target "$FARDESK_HUB")" || exit 1
[[ "$HUB_TARGET" != "local" ]] || die "the hub is reached over ssh: run this script on another machine, or give the hub an ssh target"

# The peers the hub should know: every machine but the hub, as [{name, url}]. The url (plain http, Tailscale encrypts the link) holds the machine's tailnet address (100.64.0.0/10), resolved here with `tailscale ip -4` when the host is a name: the daemon accepts no other peer address.
wanted_peers() {
  local name target host address list='[]'
  while IFS='|' read -r name target host; do
    [[ "$name" == "$FARDESK_HUB" ]] && continue
    address="$(fardesk_tailnet_address "${host:-$target}")" || { echo "$name: no tailnet address, not written as a peer" >&2; return 1; }
    list="$(jq -c --arg name "$name" --arg url "http://${address}:$FARDESK_PORT" '. + [{name: $name, url: $url}]' <<< "$list")"
  done < <(fardesk_machines)
  jq -cS 'sort_by(.name)' <<< "$list"
}

hub_peers() {
  on_machine "$HUB_TARGET" "jq -cS '(.peers // []) | sort_by(.name)' $MACHINE_CONFIG"
}

hub_peer_token_names() {
  on_machine "$HUB_TARGET" "jq -cS '(.coordinator.peerTokens // {}) | keys' $MACHINE_CONFIG"
}

wanted_token_names() {
  local name list='[]'
  while IFS='|' read -r name _; do
    [[ "$name" == "$FARDESK_HUB" ]] || list="$(jq -c --arg n "$name" '. + [$n]' <<< "$list")"
  done < <(fardesk_machines)
  jq -cS 'sort' <<< "$list"
}

link_peers() {
  local want have
  want="$(wanted_peers)" || { problem "could not resolve the tailnet address of every peer"; return; }
  have="$(hub_peers)" || { problem "hub $FARDESK_HUB: no config.json (run 10-daemon.sh first)"; return; }
  if [[ "$have" == "$want" ]]; then ok "hub peers: $want"; return; fi
  if [[ "$CHECK_ONLY" -eq 1 ]]; then would "hub peers are $have, want $want"; return; fi
  fardesk_run_helper "$HUB_TARGET" set-config.sh "$FARDESK_PEERS_FILTER" '.peers' --argjson peers "$want" > /dev/null || { problem "deploy/set-config.sh (peers) failed on the hub $FARDESK_HUB"; return; }
  changed "hub peers set to $want"
}

link_tokens() {
  local want have
  want="$(wanted_token_names)"
  have="$(hub_peer_token_names)" || { problem "hub $FARDESK_HUB: no config.json"; return; }
  if [[ "$have" == "$want" ]]; then ok "hub holds tokens for $want"; return; fi
  if [[ "$CHECK_ONLY" -eq 1 ]]; then would "hub holds tokens for $have, want $want"; return; fi
  bash "$REPO_ROOT/deploy/set-hub-peers.sh" > /dev/null || { problem "deploy/set-hub-peers.sh failed"; return; }
  changed "hub peer tokens written for $want"
}

# The hub's tailnet address: what a member sees as the source of the hub's calls (it asks Tailscale who that is).
hub_address() {
  local name target host
  while IFS='|' read -r name target host; do
    [[ "$name" == "$FARDESK_HUB" ]] || continue
    fardesk_tailnet_address "${host:-$target}"
    return
  done < <(fardesk_machines)
  return 1
}

# set_hub_address NAME TARGET ADDRESS: writes `hubAddress` on a member (deploy/set-config.sh) and restarts its daemon.
set_hub_address() {
  local name="$1" target="$2" address="$3"
  fardesk_run_helper "$target" set-config.sh "$FARDESK_HUB_ADDRESS_FILTER" '.hubAddress' --arg address "$address" > /dev/null || { problem "$name: deploy/set-config.sh (hubAddress) failed"; return; }
  changed "$name hubAddress set to $address"
}

link_hub_address() {
  local want name target have
  want="$(hub_address)" || { problem "could not resolve the tailnet address of the hub"; return; }
  while IFS='|' read -r name target _; do
    [[ "$name" == "$FARDESK_HUB" ]] && continue
    have="$(on_machine "$target" "jq -r '.hubAddress // empty' $MACHINE_CONFIG")" || { problem "$name: no config.json (run 10-daemon.sh first)"; continue; }
    if [[ "$have" == "$want" ]]; then ok "$name accepts its master token from the hub $want"; continue; fi
    if [[ "$CHECK_ONLY" -eq 1 ]]; then would "$name hubAddress is ${have:-unset}, want $want"; continue; fi
    set_hub_address "$name" "$target" "$want"
  done < <(fardesk_machines)
}

# An older daemon does not start with a config key it does not know.
STAND_INS_SINCE=4.49.0

# The Coordinator goes on at a stand-in, so it must not be turned off there. A computer that does not answer now is named by link_hub_address.
wanted_stand_ins() {
  local name target list='[]'
  while IFS= read -r name; do
    [[ -z "$name" ]] && continue
    [[ "$name" != "$FARDESK_HUB" ]] || { echo "FARDESK_STAND_INS: $name is the hub itself" >&2; return 1; }
    target="$(fardesk_machine_target "$name")" || return 1
    [[ "$(on_machine "$target" "jq .coordinator.enabled $MACHINE_CONFIG")" != false ]] || { echo "$name: its Coordinator is turned off (coordinator.enabled in its config.json), so it cannot stand in for the hub: remove that line there and restart its daemon" >&2; return 1; }
    list="$(jq -c --arg n "$name" '. + [$n]' <<< "$list")"
  done < <(printf '%s\n' "${FARDESK_STAND_INS:-}" | tr ';' '\n')
  printf '%s\n' "$list"
}

link_stand_ins() {
  local want have version
  want="$(wanted_stand_ins)" || { problem "FARDESK_STAND_INS names a computer that cannot stand in for the hub"; return; }
  have="$(on_machine "$HUB_TARGET" "jq -c '.hub.standIns // []' $MACHINE_CONFIG")" || { problem "hub $FARDESK_HUB: no config.json"; return; }
  if [[ "$have" == "$want" ]]; then ok "stand-ins of the hub: $want"; return; fi
  if [[ "$CHECK_ONLY" -eq 1 ]]; then would "stand-ins of the hub are $have, want $want"; return; fi
  version="$(fardeskd "$HUB_TARGET" --version)" || { problem "hub $FARDESK_HUB: its Fardesk does not say its version"; return; }
  fardesk_version_at_least "$version" "$STAND_INS_SINCE" || { problem "hub $FARDESK_HUB runs $version, stand-ins need $STAND_INS_SINCE: update it first (10-daemon.sh)"; return; }
  fardesk_run_helper "$HUB_TARGET" set-config.sh "$FARDESK_STAND_INS_FILTER" '.hub.standIns' --argjson names "$want" > /dev/null || { problem "deploy/set-config.sh (stand-ins) failed on the hub $FARDESK_HUB"; return; }
  changed "stand-ins of the hub set to $want"
}

link_peers
link_tokens
link_hub_address
link_stand_ins
setup_finish
