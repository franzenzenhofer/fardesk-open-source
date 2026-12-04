#!/usr/bin/env bash
# Runs ON a machine: writes the peer list into the fardeskd config and restarts the service.
# Usage: FARDESK_LABEL=<bundle prefix>.fardeskd bash set-peers.sh '<json array of {name,url}>'   (the label is needed on macOS only)
# Every url is http on a tailnet address (Tailscale encrypts the link). The peer list lets a client that knows one machine find the others after login.
set -euo pipefail
umask 077
PEERS_JSON="${1:?usage: set-peers.sh '<json array of {name,url}>'}"
. "$(dirname "$0")/fardesk-config.sh"

fardesk_config_apply '.peers = $peers' '.peers' --argjson peers "$PEERS_JSON"
