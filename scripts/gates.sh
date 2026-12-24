#!/usr/bin/env bash
# The one gate for the whole repo. Every step fails the build. Run `scripts/gates.sh --help` for the modes and lanes.
#   dry            DRY gate: zero clones (TypeScript and Swift, sources and tests)
#   check-tree, check-internal, cross-version, bats, relay   the private gates (internal/gates.sh) when it exists
#   daemon         typecheck, lint, tests with the coverage floor of daemon/fardeskd/vitest.config.ts, build
#   app            the iPhone and the Mac app build with the example settings (scripts/app-gate.sh, macOS only)
#   swift          FardeskKit + CLI tests with the coverage floor of scripts/swift-coverage.sh (lines, functions, regions)
#   ats            the CLI with the app's App Transport Security dictionary pairs over plain HTTP (macOS only)
# The floors that are really enforced (and the Node minimum, daemon/fardeskd/package.json engines) are read from the
# files that enforce them and printed in the header of every run (scripts/lib/gate-floors.sh).
# Full run (default, before every commit and release): every lane, stamps ignored. The lanes run side by side, each with
# its own log and exit code in trash/gates-last/ (the folder of the run before moves to trash/gates-prev); the summary
# prints every step's seconds, slowest first. A lane that ends without writing its exit code (killed) fails the gate; an
# interrupted gate stops its lanes. The load rule is kept by scripts/lib/gate-locks.sh: ONE full swift test at a time,
# and at most GATES_JOBS test workers at once over all lanes (a bats job holds one slot, the Swift tests one, the daemon
# tests one per vitest worker). The gate runs at a lower CPU priority (GATES_NICE), so the machine's own daemon stays quick.
# The daemon is built once, first (the build step of the daemon gates): the daemon tests, the Swift tests, the ATS check
# and the bats tests all use that build. Then two phases: every other lane side by side, with the build of the Swift tests;
# then, when all of them but the daemon tests have ended, the Swift tests and the ATS check.
# --quick (in-between runs): a lane is skipped only when its stamp says its inputs did not change since its last green
# run (stamps in trash/gate-stamps/, inputs in the one table of scripts/lib/gate-stamps.sh); a private lane that keeps its
# own stamps (the bats lane, file by file) decides itself. The leak and DRY checks always run.
# --lane <name>[,<name>]: exactly these lanes, stamps ignored. Neither is the full gate: they never print the full-run pass line.
# In a full run the private gate script can name lanes that another computer runs at the same time, on the same files
# (internal/gates.sh elsewhere); their stamps and seconds are written here, and the gate is green only when they are.
set -euo pipefail
# The gate reads no input: its tests get /dev/null, whatever the caller's stdin is (an agent's socket, a terminal).
exec < /dev/null
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
. "$ROOT/scripts/lib/gate-floors.sh"
. "$ROOT/scripts/lib/gate-stamps.sh"
. "$ROOT/scripts/lib/gate-locks.sh"
. "$ROOT/deploy/delete-scratch.sh"
PRIVATE="$ROOT/internal/gates.sh"
DAEMON_DIR="$ROOT/daemon/fardeskd"
LANES=()
LANE_PIDS=()
MODE="full"
ONLY=""
# The lanes of this run that another computer runs, and the process here that waits for them.
ELSEWHERE=""

usage() {
  echo "usage: scripts/gates.sh [full | --quick | --lane <name>[,<name>] | --help]"
  echo "  full (default)  every lane, stamps ignored: the rule before a commit and a release"
  echo "  --quick         skip a lane (bats: a test file) only when its inputs are unchanged since its last green run (says which and why)"
  echo "  --lane <name>   run exactly that lane (or several: a,b), stamps ignored. Lanes:"
  echo "    dry             zero code clones (jscpd), always part of --quick"
  echo "    check-tree      static export gates on the working tree: denylist, secrets, patterns, images (always part of --quick)"
  echo "    check-internal  owner values in tracked private files (always part of --quick)"
  echo "    cross-version   today's client against the previous daemon, and the App Store app against today's daemon (cached)"
  echo "    bats            layout, export and commit-gate tests"
  echo "    relay           the push relay Worker: typecheck, lint, tests, wire check against the daemon"
  echo "    daemon          typecheck, lint, vitest with coverage floor, build"
  echo "    app             the iPhone and the Mac app build (Debug, unsigned, example settings; macOS)"
  echo "    swift           FardeskKit tests with coverage floor"
  echo "    ats             App Transport Security check (macOS)"
  echo "  knobs (environment):"
  echo "    GATES_JOBS=<n>  test workers at once over all lanes (default $(gate_default_jobs) here, by its cores)"
  echo "    GATES_DAEMON_WORKERS=<n>  workers of the daemon tests (default 4; more only on a computer that does nothing else)"
  echo "    GATES_NICE=<n>  CPU priority of the gate, 0 to 20 (default 10; 0 = normal)"
  echo "  logs of the run: trash/gates-last/<lane>.log, step timings in trash/gates-last/timings.tsv"
}

lane_available() { gate_lane_is_private "$1" && [ ! -f "$PRIVATE" ] && return 1; return 0; }

parse_args() {
  case "${1:-full}" in
    full) ;;
    --quick) MODE="quick" ;;
    --lane)
      MODE="lane"
      ONLY="$(printf '%s' "${2:-none}" | tr ',' ' ')"
      local name
      for name in $ONLY; do
        gate_lane_is_known "$name" || { echo "unknown lane '$name'; the lanes are: $GATE_LANES" >&2; exit 2; }
        lane_available "$name" || { echo "lane '$name' needs internal/gates.sh, which this checkout does not have" >&2; exit 2; }
      done
      ;;
    -h | --help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
}

# The logs of the last run stay in trash/gates-last; the run before moves to trash/gates-prev, older ones to trash/gates-old.
rotate_logs() {
  local trash="$ROOT/trash"
  mkdir -p "$trash"
  if [ -e "$trash/gates-last" ]; then
    if [ -e "$trash/gates-prev" ]; then
      mkdir -p "$trash/gates-old"
      mv "$trash/gates-prev" "$trash/gates-old/$(date -u +%Y%m%dT%H%M%SZ)-$$"
    fi
    mv "$trash/gates-last" "$trash/gates-prev"
  fi
  # gates-old is touched by every rotation, so the sweep of trash/ never ages it out: its runs are swept one by one.
  sweep_old_entries "$trash/gates-old"
  LOGS="$trash/gates-last"
  mkdir -p "$LOGS/locks"
  : > "$LOGS/timings.tsv"
  export GATES_LOCK_DIR="$LOGS/locks" GATES_LOG_DIR="$LOGS"
}

kill_tree() {
  local pid="$1" child
  for child in $(pgrep -P "$pid" 2> /dev/null || true); do kill_tree "$child"; done
  kill "$pid" 2> /dev/null || true
}

# Background lanes die with the gate: on an interrupt, a signal or an early exit nothing keeps running.
stop_lanes() {
  local pid
  for pid in ${LANE_PIDS[@]+"${LANE_PIDS[@]}"}; do kill_tree "$pid"; done
  LANE_PIDS=()
}
trap stop_lanes EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# ---- the daemon gates: the scripts of `npm run gates:daemon`, read from package.json ----

# daemon_steps: the npm script names of gates:daemon, one per line, when it is a plain chain "npm run a && npm run b ...";
# nothing otherwise (then the whole script runs as one step, as written).
daemon_steps() {
  [ -f "$DAEMON_DIR/package.json" ] || return 0
  node -e '
    const script = ((require(process.argv[1]).scripts || {})["gates:daemon"] || "").trim();
    const parts = script.split("&&").map((part) => part.trim());
    if (script !== "" && parts.every((part) => /^npm run [A-Za-z0-9:_-]+$/.test(part))) {
      for (const part of parts) console.log(part.slice("npm run ".length));
    }' "$DAEMON_DIR/package.json"
}
DAEMON_STEPS=""
# split: the gate builds the daemon once before the lanes and runs the other scripts in the daemon lane, the tests with
# one slot per vitest worker. Without a plain chain with a build (or without a package.json) the gate runs gates:daemon
# as one step and the Swift and ATS steps after it, as before.
daemon_split() { printf '%s\n' "$DAEMON_STEPS" | grep -qx build; }
# The vitest workers: 4 (vitest.config.ts says why; GATES_DAEMON_WORKERS on a computer that does nothing else), at most the budget.
DAEMON_WORKERS="${GATES_DAEMON_WORKERS:-4}"
[ "$DAEMON_WORKERS" -le "$GATE_SLOTS" ] || DAEMON_WORKERS="$GATE_SLOTS"

daemon_npm() { (cd "$DAEMON_DIR" && npm run "$@"); }
# <name>: one script of the chain; the tests hold one slot per worker and read the number from FARDESK_TEST_WORKERS
# (vitest.config.ts), the others hold one slot.
daemon_script() {
  if [ "$1" = test ]; then FARDESK_TEST_WORKERS="$DAEMON_WORKERS" gate_with_slots "$DAEMON_WORKERS" daemon_npm test
  else gate_with_slot daemon_npm "$1"; fi
}
# Every script but the build, which ran before the lanes; the tests first (they take longest), typecheck and lint beside
# them in one more slot.
daemon_split_gates() {
  local step others=() code=0 pid=""
  for step in $DAEMON_STEPS; do
    case "$step" in build | test) ;; *) others+=("$step") ;; esac
  done
  if [ ${#others[@]} -gt 0 ]; then
    ( set -e; for step in "${others[@]}"; do echo "== npm run $step"; daemon_script "$step"; done ) &
    pid=$!
  fi
  if printf '%s\n' "$DAEMON_STEPS" | grep -qx test; then daemon_script test || code=$?; fi
  if [ -n "$pid" ]; then wait "$pid" || code=$?; fi
  return "$code"
}
daemon_gates() { if daemon_split; then daemon_split_gates; else gate_with_slot daemon_npm gates:daemon; fi; }
daemon_build() { daemon_npm build; }
swift_gates() { gate_with_swift_slot bash "$ROOT/scripts/swift-coverage.sh"; }
swift_build() { gate_with_swift_slot bash "$ROOT/scripts/swift-coverage.sh" build; }
ats_gates() { bash "$ROOT/scripts/check-ats.sh"; }
app_gates() { gate_with_slot bash "$ROOT/scripts/app-gate.sh"; }
dry_gates() { bash "$ROOT/scripts/dry-gate.sh"; }
private_step() { bash "$PRIVATE" "$1"; }

require_node() {
  local minimum="$1" have
  have="$(node -p 'process.versions.node')"
  fardesk_version_at_least "$have" "$minimum" || { echo "ERROR: node $have is older than the $minimum the daemon needs (daemon/fardeskd/package.json engines)" >&2; exit 1; }
}

# in_words <word> <words>: is the word one of them.
in_words() { case " $2 " in *" $1 "*) return 0 ;; esac; return 1; }

# selected <lane>: does the lane run here, in this run (a quick run decides per stamp later, in run_step).
selected() {
  lane_available "$1" || return 1
  if in_words "$1" "$ELSEWHERE"; then return 1; fi
  [ "$MODE" != "lane" ] || in_words "$1" "$ONLY"
}

record() { printf '%s\t%s\t%s\n' "$1" "$2" "$3" >> "$LOGS/timings.tsv"; }

hash_for_stamp() {
  local hash
  if hash="$(gate_input_hash "$1")"; then
    printf '%s\n' "$hash"
  else
    echo "warning: could not hash inputs for $1. Running it without a stamp." >&2
  fi
}

# run_step <lane> <command...>: one step with its seconds in the timings file. In a quick run a lane with a stamp is
# skipped (and says why) when its inputs are unchanged; a green step writes the stamp of its inputs as they were at its start.
run_step() {
  local step="$1" hash="" started=$SECONDS code=0
  shift
  if ! gate_lane_is_always "$step"; then
    hash="$(hash_for_stamp "$step")"
    if [ "$MODE" = "quick" ] && gate_stamp_fresh "$step" "$hash"; then
      local why="its inputs are unchanged since its last green run (trash/gate-stamps/$step)"
      echo "-- skipped $step: $why"
      record 0 "$step" "skipped: $why"
      return 0
    fi
  fi
  started=$SECONDS
  "$@" || code=$?
  echo "-- $step: $((SECONDS - started)) s (exit $code)"
  if [ "$code" = "0" ]; then record $((SECONDS - started)) "$step" "ok"; else record $((SECONDS - started)) "$step" "FAILED"; fi
  if [ "$code" = "0" ] && [ -n "$hash" ]; then gate_stamp_write "$step" "$hash"; fi
  return "$code"
}

# One lane in the background: its output goes to its log, its exit code to a file. The gate remembers every lane it started.
lane() {
  local name="$1"
  shift
  LANES+=("$name")
  ( set +e; "$@" > "$LOGS/$name.log" 2>&1; echo $? > "$LOGS/$name.code" ) &
  LANE_PIDS+=("$!")
}

# The lanes another computer runs, all in one background lane: its seconds per lane come back in elsewhere.tsv, and a
# green run writes the stamps of the files as they were when it started.
elsewhere_gates() {
  local name code=0
  for name in $ELSEWHERE; do
    gate_lane_is_always "$name" || hash_for_stamp "$name" > "$LOGS/$name.elsewhere-hash"
  done
  bash "$PRIVATE" run-elsewhere $ELSEWHERE || code=$?
  [ ! -s "$LOGS/elsewhere.tsv" ] || grep -v "$(printf '\t')hook$(printf '\t')" "$LOGS/elsewhere.tsv" >> "$LOGS/timings.tsv"
  [ "$code" = 0 ] || return "$code"
  for name in $ELSEWHERE; do
    [ ! -s "$LOGS/$name.elsewhere-hash" ] || gate_stamp_write "$name" "$(cat "$LOGS/$name.elsewhere-hash")"
  done
}

# The "code" lane, only when the daemon gates are not split: they come first, because they build the daemon the Swift
# tests start at their end.
code_gates() {
  local step
  for step in daemon swift ats; do
    selected "$step" || continue
    run_step "$step" "${step}_gates" || return 1
  done
}

# The build every later step uses, once, before those lanes start. A quick run skips it when the daemon's inputs are
# unchanged since its last green build and the build is there.
build_first() {
  daemon_split || return 0
  selected daemon || selected swift || selected ats || selected bats || return 0
  local started=$SECONDS code=0 hash
  hash="$(hash_for_stamp daemon-build)"
  if [ "$MODE" = "quick" ] && gate_stamp_fresh daemon-build "$hash" && [ -f "$DAEMON_DIR/dist/main.js" ]; then
    echo "-- skipped daemon-build: its inputs are unchanged since its last green build (trash/gate-stamps/daemon-build)"
    record 0 daemon-build "skipped: its inputs are unchanged since its last green build"
    return 0
  fi
  echo "== daemon build (used by the daemon, Swift, ATS and bats steps) =="
  daemon_build > "$LOGS/daemon-build.log" 2>&1 || code=$?
  echo "-- daemon-build: $((SECONDS - started)) s (exit $code)"
  if [ "$code" = 0 ]; then
    record $((SECONDS - started)) daemon-build ok
    if [ -n "$hash" ]; then gate_stamp_write daemon-build "$hash"; fi
  else
    record $((SECONDS - started)) daemon-build FAILED
    echo "FAILED: daemon-build (last lines of $LOGS/daemon-build.log):"
    tail -n 30 "$LOGS/daemon-build.log"
  fi
  return "$code"
}

# Phase 1: the light leak and DRY lanes first, then the build, then the lanes that use it, side by side.
start_lanes() {
  local step
  if [ -n "$ELSEWHERE" ]; then lane elsewhere elsewhere_gates; fi
  if selected dry; then lane dry run_step dry dry_gates; fi
  for step in check-tree check-internal; do
    if selected "$step"; then lane "$step" run_step "$step" private_step "$step"; fi
  done
  build_first || return 1
  if daemon_split && selected daemon; then lane daemon run_step daemon daemon_gates; fi
  if selected app; then lane app run_step app app_gates; fi
  # A quick run leaves the build to the Swift lane: it is skipped there when nothing changed.
  if daemon_split && selected swift && [ "$MODE" = full ]; then lane swift-build swift_build; fi
  for step in cross-version bats relay; do
    if selected "$step"; then lane "$step" run_step "$step" private_step "$step"; fi
  done
  if ! daemon_split && { selected daemon || selected swift || selected ats; }; then lane code code_gates; fi
}

# Phase 2 (split daemon gates only): the Swift tests and the ATS check, when every lane here but the daemon tests has
# ended. The Swift tests take all cores for about a minute; the daemon tests mostly wait for real programs and models.
start_phase_2() {
  local step
  daemon_split || return 0
  for step in swift ats; do
    if selected "$step"; then lane "$step" run_step "$step" "${step}_gates"; fi
  done
}

wait_lanes() {
  local pid
  for pid in ${LANE_PIDS[@]+"${LANE_PIDS[@]}"}; do wait "$pid" || true; done
  LANE_PIDS=()
}
# Waits for every lane but the daemon tests and what another computer does.
wait_for_phase_1() {
  local i running=()
  for i in "${!LANE_PIDS[@]}"; do
    if in_words "${LANES[$i]}" "daemon elsewhere"; then running+=("${LANE_PIDS[$i]}"); else wait "${LANE_PIDS[$i]}" || true; fi
  done
  LANE_PIDS=(${running[@]+"${running[@]}"})
}

# The hook install and the sweep of leftover work folders (#438) are quick and come first, before any private lane starts.
install_hook() {
  [ -f "$PRIVATE" ] || return 0
  local started=$SECONDS name private=0
  for name in $ONLY; do if gate_lane_is_private "$name"; then private=1; fi; done
  [ "$MODE" != "lane" ] || [ "$private" = 1 ] || return 0
  bash "$PRIVATE" start
  record $((SECONDS - started)) hook ok
}

summary() {
  echo "== Step timings, slowest first =="
  sort -t "$(printf '\t')" -k1,1nr "$LOGS/timings.tsv" | awk -F '\t' '{ printf "   %5d s  %-15s %s\n", $1, $2, $3 }'
  echo "   total: $SECONDS s"
}

# Which steps ran and which were skipped, from the timings file.
steps_with_status() { awk -F '\t' -v want="$1" 'index($3, want) == 1 { printf "%s ", $2 }' "$LOGS/timings.tsv"; }

check_lanes() {
  local name failed=0
  for name in ${LANES[@]+"${LANES[@]}"}; do
    if [ ! -f "$LOGS/$name.code" ]; then
      failed=1
      echo "FAILED: $name ended without writing its exit code (it was killed); last lines of $LOGS/$name.log:"
      tail -n 30 "$LOGS/$name.log"
    elif [ "$(cat "$LOGS/$name.code")" != "0" ]; then
      failed=1
      echo "FAILED: $name (last lines of $LOGS/$name.log):"
      tail -n 30 "$LOGS/$name.log"
    fi
  done
  return "$failed"
}

parse_args "$@"
export GATES_MODE="$MODE" GATES_JOBS="$GATE_SLOTS"
GATES_NICE="${GATES_NICE:-10}"
[ "$GATES_NICE" = 0 ] || renice -n "$GATES_NICE" -p $$ > /dev/null 2>&1 || true
DAEMON_FLOOR="$(gate_daemon_floor)"
SWIFT_FLOOR="$(gate_swift_floor)"
MIN_NODE="$(fardesk_min_node)"
require_node "$MIN_NODE"
DAEMON_STEPS="$(daemon_steps)"
# Asked in every mode: a full run that wrote a lane stamp for such a lane put a file where the lane keeps its own stamp
# folder (trash/gate-stamps/bats), and the next run of that lane failed before its first test (2026-12-02).
if [ -f "$PRIVATE" ]; then
  GATE_SELF_STAMPED_LANES="$(bash "$PRIVATE" self-stamped-lanes)" || {
    echo "ERROR: $PRIVATE self-stamped-lanes failed" >&2
    exit 1
  }
fi
sweep_checkout_trash "$ROOT"
rotate_logs
gate_tool_versions > /dev/null # once, here: every lane inherits the answer instead of asking xcodebuild again
label="$MODE"
[ "$MODE" != "lane" ] || label="lane $ONLY"
if [ "$MODE" = full ] && [ -f "$PRIVATE" ]; then ELSEWHERE="$(bash "$PRIVATE" elsewhere)"; fi
echo "== Gates ($label), logs in $LOGS =="
[ -z "$ELSEWHERE" ] || echo "   on another computer at the same time: $ELSEWHERE"
echo "   floors enforced: daemon coverage $DAEMON_FLOOR %, FardeskKit lines, functions and regions $SWIFT_FLOOR %, node $MIN_NODE or newer (this run: $(node --version))"
echo "   budget: $GATE_SLOTS test workers at once (GATES_JOBS), CPU priority nice $GATES_NICE (GATES_NICE)"
install_hook
failed=0
if start_lanes; then
  wait_for_phase_1
  start_phase_2
else
  failed=1
fi
wait_lanes

check_lanes || failed=1
summary
[ "$failed" = "0" ] || { echo "GATES FAILED ($label) in $SECONDS s"; exit 1; }
# Green: the private build caches of superseded releases go (a lane run leaves them).
[ "$MODE" = "lane" ] || [ ! -f "$PRIVATE" ] || bash "$PRIVATE" release-caches
case "$MODE" in
  full) echo "ALL GATES PASSED (full) in $SECONDS s" ;;
  quick) echo "QUICK RUN PASSED in $SECONDS s, NOT the full gate. Ran: $(steps_with_status ok)| skipped (inputs unchanged since the last green run): $(steps_with_status skipped)| run scripts/gates.sh before a commit or release" ;;
  lane) echo "LANE $ONLY PASSED in $SECONDS s, NOT the full gate" ;;
esac
