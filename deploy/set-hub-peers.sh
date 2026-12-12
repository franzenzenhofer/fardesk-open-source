#!/usr/bin/env bash
# Gives the hub machine the tokens of the other machines, so the hub and the coordinator can call them: writes
# coordinator.peerTokens on the hub. The tokens travel in memory and over ssh stdin (never on a command line) and are
# written in place by deploy/fardesk-config.sh (a temporary file in the config's own private folder, then a move): no
# token file is left on the hub, here or in the Trash, and no copy of the config.
# Usage: bash deploy/set-hub-peers.sh [<hub ssh target|local> <peer name>=<ssh target|local> ...]
# Without arguments the hub is FARDESK_HUB and the peers are the other machines of FARDESK_MACHINES (fardesk.env).
# Example: bash deploy/set-hub-peers.sh build-server "Studio=local" "Laptop=laptop"
set -euo pipefail
umask 077
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
. "$ROOT/scripts/lib/fardesk-env.sh"
. "$ROOT/deploy/fardesk-config.sh"
fardesk_load_env

# The tokens of the peers become one JSON object; the hub's filter reads it from the script text on stdin.
PEER_TOKENS_FILTER='.coordinator = ((.coordinator // {}) + {peerTokens: $t[0]})'

default_arguments() {
  fardesk_require FARDESK_HUB FARDESK_MACHINES
  local name target
  HUB="$(fardesk_machine_target "$FARDESK_HUB")"
  PEERS=()
  while IFS='|' read -r name target _; do
    if [ "$name" != "$FARDESK_HUB" ]; then PEERS+=("$name=$target"); fi
  done < <(fardesk_machines)
}

if [ "$#" -gt 0 ]; then
  HUB="$1"
  shift
  PEERS=("$@")
else
  default_arguments
fi
if [ "$HUB" = "local" ]; then
  echo "the hub must be reached over ssh: run this script from another machine or give the hub an ssh target" >&2
  exit 1
fi
[ "${#PEERS[@]}" -gt 0 ] || { echo "no peers: the hub has nothing to link" >&2; exit 1; }

# A login shell on the member, like every other remote call: jq may live only on the login PATH (Homebrew on a Mac).
peer_token() { # ssh target or local
  if [ "$1" = "local" ]; then jq -r .token "$(fardesk_config_path)"; else printf '%s\n' "jq -r .token $FARDESK_REMOTE_CONFIG" | ssh "$1" 'bash -l -s'; fi
}

# One {name: token} object per peer; the token goes into jq through stdin, so no process list ever shows it.
ENTRIES=''
for peer in "${PEERS[@]}"; do
  name="${peer%%=*}"
  token="$(peer_token "${peer#*=}")"
  [ -n "$token" ] && [ "$token" != "null" ] || { echo "no token found for $name" >&2; exit 1; }
  ENTRIES+="$(printf '%s' "$token" | jq -Rsc --arg name "$name" '{($name): .}')"$'\n'
done
TOKENS="$(printf '%s' "$ENTRIES" | jq -sc 'add')"

# The hub runs this text with `bash -s`: the config library, then the rewrite with the tokens as a quoted word of the
# script text. printf is a shell builtin there, so no process on the hub ever has a token in its arguments.
remote_program() {
  printf '%s\n' 'set -euo pipefail'
  cat "$ROOT/deploy/fardesk-config.sh"
  printf '%s\n' "fardesk_config_rewrite '$PEER_TOKENS_FILTER' --slurpfile t <(printf '%s' $(printf '%q' "$TOKENS"))"
  printf '%s\n' "jq -c '.coordinator.peerTokens | keys' \"\$(fardesk_config_path)\""
}

remote_program | ssh "$HUB" 'umask 077 && bash -l -s'
