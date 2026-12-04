# Sourced. run_detached: runs a command in a session of its own (deploy/detach.mjs) and waits for its exit code.
# If the caller dies meanwhile (it was started by the daemon that the command restarts), the command still finishes.
# Usage: run_detached <node> <seconds to wait> <log file> <command> [args...]
#   Prints the command's output when it ends and returns its exit code; 1 when it did not end in time.
DETACH_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

run_detached() {
  local node="$1" wait_seconds="$2" log="$3"
  shift 3
  local result="$log.result" started=$SECONDS
  : > "$log"
  mv -f "$result" "$result.previous" 2>/dev/null || true
  "$node" "$DETACH_DIR/detach.mjs" "$log" /bin/bash "$DETACH_DIR/with-result.sh" "$result" "$@" > /dev/null || return 1
  # By the clock, not by a count of naps: on a loaded machine the count and the time part ways.
  while [ ! -s "$result" ] && [ "$((SECONDS - started))" -lt "$wait_seconds" ]; do sleep 0.5; done
  cat "$log"
  [ -s "$result" ] || { echo "no result after ${wait_seconds} s (it goes on detached, log: $log)" >&2; return 1; }
  return "$(cat "$result")"
}
