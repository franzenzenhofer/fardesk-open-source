#!/usr/bin/env bash
# Sourced by scripts/gates.sh and scripts/swift-coverage.sh: the floors the gate really enforces, each read from the
# file that enforces it, so the gate's header cannot drift from the gate.

# shellcheck source=fardesk-env.sh
. "$(dirname "${BASH_SOURCE[0]}")/fardesk-env.sh"

SWIFT_COVERAGE_FLOOR_DEFAULT=80

# gate_swift_floor: percent of lines, functions and regions of FardeskKit that scripts/swift-coverage.sh demands.
gate_swift_floor() {
  printf '%s\n' "${FARDESK_SWIFT_COVERAGE_FLOOR:-$SWIFT_COVERAGE_FLOOR_DEFAULT}"
}

# gate_daemon_floor: percent coverage the daemon tests demand (COVERAGE_FLOOR in daemon/fardeskd/vitest.config.ts).
gate_daemon_floor() {
  local config="$FARDESK_REPO_ROOT/daemon/fardeskd/vitest.config.ts" floor
  floor="$(sed -n 's/^const COVERAGE_FLOOR = \([0-9][0-9]*\);.*/\1/p' "$config" 2> /dev/null | head -n 1)"
  [[ -n "$floor" ]] || { printf 'no COVERAGE_FLOOR in %s\n' "$config" >&2; return 1; }
  printf '%s\n' "$floor"
}
