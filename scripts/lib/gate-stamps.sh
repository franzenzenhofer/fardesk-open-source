#!/usr/bin/env bash
# Sourced by scripts/gates.sh: the lanes of the gate, the input files of each lane (ONE table, below) and the stamps
# that let `gates.sh --quick` skip a lane whose inputs did not change since its last green run.
# Needs ROOT (the repository root) set by the caller.

# Every lane name `gates.sh --lane <name>` accepts, in the order the help prints them.
GATE_LANES="dry check-tree check-internal cross-version bats relay daemon app swift ats"
# Leak and DRY checks have no input list: they run on every quick run, never from a stamp.
GATE_ALWAYS_LANES="dry check-tree check-internal"
# Lanes that need the private gate script; a checkout without it (the public copy) has only the others.
GATE_PRIVATE_LANES="check-tree check-internal cross-version bats relay"

# What judges every lane: the gate command and its helpers. Part of every hash (#502).
GATE_COMMON_INPUTS="scripts/gates.sh scripts/lib/gate-stamps.sh scripts/lib/gate-locks.sh scripts/lib/gate-floors.sh deploy/delete-scratch.sh"

# The one table. A directory counts with every file below it (not node_modules, dist, .build, nor a coverage profile a test program left); a name may be a glob.
gate_lane_inputs() {
  case "$1" in
    daemon-build) echo "daemon/fardeskd/src daemon/fardeskd/package.json daemon/fardeskd/package-lock.json daemon/fardeskd/tsconfig*.json" ;;
    daemon) echo "daemon/fardeskd/src daemon/fardeskd/test daemon/fardeskd/scripts daemon/fardeskd/schema daemon/fardeskd/skills daemon/fardeskd/package.json daemon/fardeskd/package-lock.json daemon/fardeskd/tsconfig*.json daemon/fardeskd/vitest.config.ts daemon/fardeskd/eslint.config.* scripts/lib/gate-floors.sh" ;;
    # Named one by one: the generated project, its Info.plist files and the owner's Local.xcconfig are no input.
    app) echo "apps/Fardesk/project.yml apps/Fardesk/Config/Local.example.xcconfig apps/Fardesk/Config/Version.xcconfig apps/Fardesk/PushExtension apps/Fardesk/Resources apps/Fardesk/Shared apps/Fardesk/Sources apps/Fardesk/UITests apps/Fardesk/Widgets packages/FardeskKit scripts/app-gate.sh" ;;
    swift) echo "packages/FardeskKit daemon/fardeskd/src daemon/fardeskd/package.json daemon/fardeskd/package-lock.json daemon/fardeskd/test/fixtures scripts/swift-coverage.sh scripts/lib/swift-shards.mjs scripts/lib/gate-floors.sh scripts/lib/fardesk-env.sh" ;;
    ats) echo "apps/Fardesk/project.yml apps/Fardesk/Config/WidgetsInfo.plist packages/FardeskKit daemon/fardeskd/src daemon/fardeskd/package.json scripts/check-ats.sh scripts/lib/ats-probe.swift scripts/lib/fardesk-env.sh" ;;
    cross-version) echo "daemon/fardeskd/src daemon/fardeskd/package.json daemon/fardeskd/package-lock.json packages/FardeskKit internal VERSION scripts/lib" ;;
    bats) echo "internal scripts deploy public VERSION .gitignore apps/Fardesk/Sources packages/FardeskKit/Sources" ;;
    # The relay Worker lives in the private part (its sources, tests and package files), plus the daemon files its wire check compares.
    relay) echo "internal daemon/fardeskd/src/contract daemon/fardeskd/src/push" ;;
    *) echo "" ;;
  esac
}

# A private lane that keeps its own stamps (the private gate script names them when asked with `self-stamped-lanes`;
# scripts/gates.sh reads them into GATE_SELF_STAMPED_LANES) decides itself what a quick run skips, and says so; the lane
# as a whole has no stamp then.
GATE_SELF_STAMPED_LANES="${GATE_SELF_STAMPED_LANES:-}"
gate_lane_is_always() {
  case " $GATE_ALWAYS_LANES $GATE_SELF_STAMPED_LANES " in *" $1 "*) return 0 ;; esac
  return 1
}
gate_lane_is_known() { case " $GATE_LANES " in *" $1 "*) return 0 ;; esac; return 1; }
gate_lane_is_private() { case " $GATE_PRIVATE_LANES " in *" $1 "*) return 0 ;; esac; return 1; }

GATE_TOOLS=""
# A new node, npm, Swift or Xcode can change what a lane proves, so their versions are part of every hash.
gate_tool_versions() {
  if [ -z "$GATE_TOOLS" ]; then
    GATE_TOOLS="node $(node --version 2> /dev/null || echo none)
npm $(npm --version 2> /dev/null || echo none)
swift $(swift --version 2>&1 | tr '\n' ' ' || true)
xcodebuild $(xcodebuild -version 2>&1 | tr '\n' ' ' || true)"
  fi
  printf '%s\n' "$GATE_TOOLS"
}

# gate_input_hash <lane>: SHA-256 over the tool versions and the path + SHA-256 of every input file of the lane.
gate_input_hash() {
  local lane="$1" spec file hash
  hash="$(
    set -o pipefail
    {
      cd "$ROOT" || exit 1
      gate_tool_versions
      for spec in $GATE_COMMON_INPUTS $(gate_lane_inputs "$lane"); do
        for file in $spec; do
          [ -e "$file" ] || continue
          find "$file" -type f -not -path '*/node_modules/*' -not -path '*/dist/*' -not -path '*/.build/*' -not -name .DS_Store -not -name '*.profraw' || exit 1
        done
      done | LC_ALL=C sort -u | tr '\n' '\0' | xargs -0 shasum -a 256
    } | shasum -a 256 | cut -d' ' -f1
  )" || return 1
  printf '%s\n' "$hash"
}

gate_stamp_file() { printf '%s\n' "$ROOT/trash/gate-stamps/$1"; }

# gate_stamp_write <lane> <hash>: called only after the lane ended green.
gate_stamp_write() {
  mkdir -p "$ROOT/trash/gate-stamps"
  printf '%s\n' "$2" > "$(gate_stamp_file "$1")"
}

# gate_stamp_fresh <lane> <hash>: true when the last green run saw exactly these inputs.
gate_stamp_fresh() {
  local stamp
  [ -n "$2" ] || return 1
  stamp="$(gate_stamp_file "$1")"
  [ -f "$stamp" ] && [ "$(cat "$stamp")" = "$2" ]
}
