#!/usr/bin/env bash
# Restarts the fardeskd service of this user. Run it detached (fardesk_restart_daemon in deploy/fardesk-config.sh):
# restarting the daemon ends a caller the daemon started. macOS: launchctl kickstart -k of the agent
# <bundle prefix>.fardeskd (FARDESK_LABEL). Linux: the systemd user unit, no label needed.
set -euo pipefail
. "$(dirname "$0")/fardesk-config.sh"

if [ "$(uname -s)" = "Darwin" ]; then
  : "${FARDESK_LABEL:?set FARDESK_LABEL to the launchd label of the daemon (<bundle prefix>.fardeskd)}"
  launchctl kickstart -k "gui/$(id -u)/$FARDESK_LABEL"
else
  systemctl --user restart "$FARDESK_SERVICE_UNIT"
fi
