#!/usr/bin/env bash
# Loads a launchd agent from its (new) plist: the ONLY place that boots a Fardesk agent out. Run it detached
# (deploy/detach.sh): it stops the running daemon, and with it anything the daemon started.
# It always ends loaded: the new plist is linted first, then bootout, wait until the old job is gone, bootstrap
# (retried), kickstart, then it checks that the job runs with a pid. When the new plist is invalid or cannot be loaded,
# the previous plist (third argument, kept by the installer) is put back and loaded instead, so the daemon still runs;
# the exit code is then 1, because the new plist was not the one that went live. Safe to run again at any time.
# Exit 0 = the new plist is loaded and running.
# It ends within FARDESK_SWAP_DEADLINE seconds by the clock (150 unless set): every wait and retry stops at that
# deadline, so its waiter (install-local.sh, which waits the deadline plus a margin) always hears its answer. Without
# it, a swap on a loaded machine outlasted a fixed 90 s wait and the deploy said "failed" while the swap then ended
# loaded and running (#247).
# Usage: bash swap-launchd.sh <plist> <label> [<previous plist>]
set -uo pipefail
PLIST="${1:?usage: swap-launchd.sh <plist> <label> [<previous plist>]}"
LABEL="${2:?usage: swap-launchd.sh <plist> <label> [<previous plist>]}"
PREVIOUS="${3:-}"
DOMAIN="gui/$(id -u)"
ATTEMPTS=5
DEADLINE="${FARDESK_SWAP_DEADLINE:-150}"
in_time() { [ "$SECONDS" -lt "$DEADLINE" ]; }

loaded() { launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; }
running() { launchctl print "$DOMAIN/$LABEL" 2>/dev/null | grep -E '^[[:space:]]*pid = [0-9]+' > /dev/null; }

unload() {
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  # bootout is asynchronous: wait until the old job is gone before loading the next one.
  for _ in $(seq 1 20); do loaded || break; in_time || break; sleep 0.5; done
}

# Loads the plist at $PLIST and returns 0 once the job runs with a pid.
load_and_run() {
  local attempt
  for attempt in $(seq 1 "$ATTEMPTS"); do
    # The first attempt always runs, also past the deadline: the agent must never stay unloaded.
    [ "$attempt" -eq 1 ] || in_time || { echo "swap-launchd: the deadline of $DEADLINE s passed before $LABEL showed a pid"; return 1; }
    # A job that was loaded already gets a new process (kickstart -k). A job this attempt bootstraps was just started by
    # launchd: -k would kill that process and block until launchd's respawn throttle (10 s) let it start again, past any
    # deadline (measured 2026-12-13: 10.03 s with -k, 0.01 s without), so a plain kickstart only starts it if it is not up.
    local kick=(kickstart -k)
    if ! loaded; then
      launchctl bootstrap "$DOMAIN" "$PLIST" || echo "swap-launchd: bootstrap attempt $attempt failed"
      kick=(kickstart)
    fi
    if loaded; then
      launchctl "${kick[@]}" "$DOMAIN/$LABEL" || true
      for _ in $(seq 1 20); do
        if running; then return 0; fi
        in_time || break
        sleep 0.5
      done
    fi
    sleep 1
  done
  return 1
}

restore_previous() {
  [ -n "$PREVIOUS" ] && [ -f "$PREVIOUS" ] || return 1
  echo "swap-launchd: the new plist did not load, putting the previous one back"
  cp -f "$PREVIOUS" "$PLIST" || return 1
  unload
  load_and_run
}

if plutil -lint "$PLIST" > /dev/null 2>&1; then
  unload
  if load_and_run; then echo "swap-launchd: $LABEL loaded and running"; exit 0; fi
  # Past the deadline a loaded job stays as it is (launchd starts it): putting the previous plist back now would boot a
  # good new daemon out only because the machine was slow to show its pid.
  if ! in_time && loaded; then
    echo "swap-launchd: $LABEL is loaded but showed no pid within the deadline of $DEADLINE s; look at 'fardeskd status'" >&2
    exit 1
  fi
else
  echo "swap-launchd: $PLIST is not a valid plist" >&2
  if running; then echo "swap-launchd: $LABEL keeps running untouched, the new plist is NOT live" >&2; exit 1; fi
fi
if restore_previous; then
  echo "swap-launchd: $LABEL runs with the previous plist; the new one is NOT live" >&2
  exit 1
fi
echo "swap-launchd: $LABEL NOT running: run launchctl bootstrap $DOMAIN $PLIST" >&2
exit 1
