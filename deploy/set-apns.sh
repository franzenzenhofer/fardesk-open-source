#!/usr/bin/env bash
# Installs the APNs key and settings for fardeskd on one machine and restarts the service.
# Usage: bash deploy/set-apns.sh <ssh-host|local> [<path to AuthKey_XXXX.p8> <key id> <team id> <topic>]
# Missing arguments come from fardesk.env: FARDESK_APNS_KEY_PATH, FARDESK_APNS_KEY_ID, FARDESK_TEAM_ID, <prefix>.fardesk.
# The key is copied next to the daemon config on the target (mode 600). It never enters the repo.
set -euo pipefail
umask 077
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
. "$ROOT/scripts/lib/fardesk-env.sh"
. "$ROOT/deploy/fardesk-config.sh"
fardesk_load_env
fardesk_require FARDESK_BUNDLE_PREFIX
FARDESK_LABEL="$(fardesk_label)"
export FARDESK_LABEL
TARGET="${1:?target}"
KEY_FILE="${2:-${FARDESK_APNS_KEY_PATH:?key file (argument 2 or FARDESK_APNS_KEY_PATH)}}"
KEY_ID="${3:-${FARDESK_APNS_KEY_ID:?key id (argument 3 or FARDESK_APNS_KEY_ID)}}"
TEAM_ID="${4:-${FARDESK_TEAM_ID:?team id (argument 4 or FARDESK_TEAM_ID)}}"
TOPIC="${5:-$FARDESK_BUNDLE_PREFIX.fardesk}"
KEY_NAME="$(basename "$KEY_FILE")"
APNS_FILTER='.apns = {keyPath: $key, keyId: $id, teamId: $team, topic: $topic}'
APNS_SHOW='.apns | {keyId, teamId, topic}'

# The key sits in the folder of the daemon config: on this computer wherever FARDESK_CONFIG points, remotely in the default one.
if [ "$TARGET" = "local" ]; then
  KEY_DIR="$(dirname "$(fardesk_config_path)")"
  mkdir -p "$KEY_DIR"
  install -m 600 "$KEY_FILE" "$KEY_DIR/$KEY_NAME"
else
  KEY_DIR="~/$(dirname "$FARDESK_CONFIG_REL")"
  fardesk_ship_helpers "$TARGET" set-config.sh
  scp -q "$KEY_FILE" "$TARGET:$(dirname "$FARDESK_CONFIG_REL")/$KEY_NAME"
  ssh -o BatchMode=yes "$TARGET" "chmod 600 $KEY_DIR/$(fardesk_quote "$KEY_NAME")"
fi
fardesk_exec_helper "$TARGET" set-config.sh "$APNS_FILTER" "$APNS_SHOW" \
  --arg key "$KEY_DIR/$KEY_NAME" --arg id "$KEY_ID" --arg team "$TEAM_ID" --arg topic "$TOPIC"
