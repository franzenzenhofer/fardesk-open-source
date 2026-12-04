#!/usr/bin/env bash
# Runs ON a machine: changes the fardeskd config with a jq filter, restarts the service and prints what the config says now.
# Usage: FARDESK_LABEL=<bundle prefix>.fardeskd [FARDESK_CONFIG_BACKUP=1] bash set-config.sh <jq filter> <jq filter to show> [jq options...]
# Example: bash set-config.sh '.peers = $peers' '.peers' --argjson peers '[]'
set -euo pipefail
umask 077
. "$(dirname "$0")/fardesk-config.sh"
[ "$#" -ge 2 ] || { echo "usage: set-config.sh <jq filter> <jq filter to show> [jq options...]" >&2; exit 2; }
fardesk_config_apply "$@"
