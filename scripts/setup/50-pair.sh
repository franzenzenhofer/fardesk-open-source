#!/usr/bin/env bash
# Shows the pairing QR code of the hub (or of the one machine when there is no hub). Scan it in the app.
# The QR code opens as a picture on the screen of the machine it runs on (fardeskd pair --show); it is never printed,
# so no agent or log sees it. A headless machine has no screen: pair from a device that is already paired instead
# (Settings, Pair another device). --check verifies the daemon answers on that machine.
# Usage: bash scripts/setup/50-pair.sh [--check]
set -uo pipefail
. "$(dirname "$0")/../lib/setup-common.sh"
setup_init "$@"

fardesk_require FARDESK_MACHINES || exit 1
NAME="${FARDESK_HUB:-}"
if [[ -z "$NAME" ]]; then
  NAME="$(fardesk_machines | head -1 | cut -d'|' -f1)"
  [[ "$(fardesk_machines | wc -l | tr -d ' ')" -eq 1 ]] || die "no FARDESK_HUB and several machines: pair with each machine by hand, name one in FARDESK_HUB"
fi
TARGET="$(machine_target "$NAME")" || exit 1

if status="$(fardeskd "$TARGET" status 2>&1)" && grep -q "daemon: answers" <<< "$status"; then
  ok "$NAME: the daemon answers"
else
  problem "$NAME: the daemon does not answer (run scripts/setup/10-daemon.sh \"$NAME\")"
fi
[[ "$CHECK_ONLY" -eq 1 || "$FAILED" -ne 0 ]] && setup_finish && exit 0
say "The QR code opens on the screen of $NAME. Scan it in the Fardesk app (Settings, Add machine):"
fardeskd "$TARGET" pair --show || die "fardeskd pair --show failed on $NAME (a machine without a screen cannot show it: open Settings, Pair another device in an app that is already paired)"
setup_finish
