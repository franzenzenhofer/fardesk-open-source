#!/usr/bin/env bash
# Sourced by scripts/gates.sh and the private gate script: the load rule of the gate as small locks.
#   worker budget: GATES_JOBS test slots in all (default: gate_default_jobs, by the CPU cores; the older
#               name GATES_TEST_SLOTS is still read). Every test-running process of the gate holds slots while it runs: a bats
#               job one, the Swift tests one, the daemon tests one per vitest worker. So the gate never runs more test
#               workers at once than the budget, whatever lanes run side by side.
#   swift lock: at most ONE full `swift test` at a time, whichever step wants it (FardeskKit coverage run or the client
#               tests of the cross-version gate).
# Order is always swift lock first, then slots, so two waiters can never wait for each other. Only one step takes more
# than one slot (the daemon tests); while it waits it raises a flag that keeps single-slot takers back, so a stream of
# short bats jobs cannot starve it.
# A lock is a directory made with mkdir (atomic). The folder is GATES_LOCK_DIR, set by scripts/gates.sh inside its own
# log folder; when it is unset (a step run by hand) nothing is locked and the command just runs.

# gate_default_jobs: all CPU cores but two, or half of them plus one where that is more, at least 2 (6 on 8 cores, 8 on 10).
# The daemon tests take four of the slots for most of a run; with half the cores plus one the bats jobs had two left on 10
# cores and ended last (2026-12-24). As many slots as cores is too many: 8 on 8 cores had a load of 40 to 57 (2026-12-02).
gate_default_jobs() {
  local cores jobs
  cores="$(getconf _NPROCESSORS_ONLN 2> /dev/null || sysctl -n hw.ncpu 2> /dev/null || echo 4)"
  jobs=$((cores / 2 + 1))
  [ "$jobs" -ge $((cores - 2)) ] || jobs=$((cores - 2))
  [ "$jobs" -ge 2 ] || jobs=2
  printf '%s\n' "$jobs"
}

GATE_SLOTS="${GATES_JOBS:-${GATES_TEST_SLOTS:-$(gate_default_jobs)}}"

# gate_many_waiting: true while a living many-slot taker waits (its flag names its process; a dead one's flag is ignored).
gate_many_waiting() {
  local flag="${GATES_LOCK_DIR:-/nonexistent}/wants-many" pid
  [ -d "$flag" ] || return 1
  pid="$(cat "$flag/pid" 2> /dev/null || true)"
  [ -n "$pid" ] && kill -0 "$pid" 2> /dev/null
}

# gate_take [--yield] <dir...>: waits until one of the directories can be made; prints the one it got. With --yield (a
# single test slot) it also waits while a many-slot taker waits.
gate_take() {
  local dir yield=0
  [ "${1:-}" != "--yield" ] || { yield=1; shift; }
  while :; do
    if [ "$yield" = 0 ] || ! gate_many_waiting; then
      for dir in "$@"; do
        if mkdir "$dir" 2> /dev/null; then printf '%s\n' "$dir"; return 0; fi
      done
    fi
    sleep 1
  done
}

# gate_run_holding [--yield] <what> <dir...> -- <command...>
gate_run_holding() {
  local yield=()
  [ "${1:-}" != "--yield" ] || { yield=(--yield); shift; }
  local what="$1" started=$SECONDS held code=0
  shift
  local dirs=() arg
  for arg in "$@"; do
    shift
    [ "$arg" != "--" ] || break
    dirs+=("$arg")
  done
  held="$(gate_take ${yield[@]+"${yield[@]}"} "${dirs[@]}")"
  [ $((SECONDS - started)) -lt 2 ] || echo "-- waited $((SECONDS - started)) s for $what"
  "$@" || code=$?
  rmdir "$held" 2> /dev/null || true
  return "$code"
}

gate_slot_dirs() {
  local i
  for i in $(seq 1 "$GATE_SLOTS"); do printf '%s\n' "$GATES_LOCK_DIR/slot.$i"; done
}

# gate_with_slot <command...>: one of the test slots for the duration of the command.
gate_with_slot() {
  [ -n "${GATES_LOCK_DIR:-}" ] || { "$@"; return; }
  local dirs=()
  while IFS= read -r line; do dirs+=("$line"); done < <(gate_slot_dirs)
  gate_run_holding --yield "a test slot" "${dirs[@]}" -- "$@"
}

# gate_with_slots <n> <command...>: n test slots (at most the whole budget) for the duration of the command.
gate_with_slots() {
  local want="$1" started=$SECONDS code=0 line
  shift
  [ -n "${GATES_LOCK_DIR:-}" ] || { "$@"; return; }
  [ "$want" -le "$GATE_SLOTS" ] || want="$GATE_SLOTS"
  local dirs=() held=()
  while IFS= read -r line; do dirs+=("$line"); done < <(gate_slot_dirs)
  mkdir -p "$GATES_LOCK_DIR/wants-many"
  echo "${BASHPID:-$$}" > "$GATES_LOCK_DIR/wants-many/pid"
  while [ ${#held[@]} -lt "$want" ]; do held+=("$(gate_take "${dirs[@]}")"); done
  mv "$GATES_LOCK_DIR/wants-many" "$GATES_LOCK_DIR/wants-many.done.${BASHPID:-$$}" 2> /dev/null || true
  [ $((SECONDS - started)) -lt 2 ] || echo "-- waited $((SECONDS - started)) s for $want test slots"
  "$@" || code=$?
  for line in "${held[@]}"; do rmdir "$line" 2> /dev/null || true; done
  return "$code"
}

# gate_with_swift_slot <command...>: the swift lock, then a test slot, for the duration of the command.
gate_with_swift_slot() {
  [ -n "${GATES_LOCK_DIR:-}" ] || { "$@"; return; }
  gate_run_holding "the swift lock" "$GATES_LOCK_DIR/swift" -- gate_with_slot "$@"
}
