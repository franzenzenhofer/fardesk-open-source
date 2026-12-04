#!/usr/bin/env bash
# Runs ON a member machine: writes the hub's tailnet address (`hubAddress`) into the fardeskd config and restarts the service.
# Usage: FARDESK_LABEL=<bundle prefix>.fardeskd bash set-hub-address.sh <tailnet address of the hub>   (the label is needed on macOS only)
# The member then accepts its master token (which the hub holds) from the hub's Tailscale node, and from this computer, nowhere else.
set -euo pipefail
umask 077
HUB_ADDRESS="${1:?usage: set-hub-address.sh <tailnet address of the hub>}"
. "$(dirname "$0")/fardesk-config.sh"

fardesk_config_apply '.hubAddress = $address' '.hubAddress' --arg address "$HUB_ADDRESS"
