#!/usr/bin/env bash
# Runs the FardeskKit tests with coverage and gates lines, functions and regions
# against a pragmatic floor for packages/FardeskKit/Sources.
#   swift-coverage.sh [build]     build: only builds the tests, so that a later run starts with them at once
# The tests run in FARDESK_SWIFT_SHARDS processes side by side (default: 6 for 10 CPU cores, 4 for 8), each of them one
# test after the other (scripts/lib/swift-shards.mjs): every integration suite starts a real daemon, and 70 of them in
# parallel pushed timing-based tests (follow, kill) past their deadlines. One process took 447 to 584 s; six
# take 71 s, with a login keychain that is not full of old test entries (2026-12-23).
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_dir="$(cd "$script_dir/.." && pwd)"
. "$script_dir/lib/gate-floors.sh"
. "$repo_dir/deploy/delete-scratch.sh"
package_dir="$repo_dir/packages/FardeskKit"
sources_dir="$package_dir/Sources"

default_shards() {
  local shards=$(($(sysctl -n hw.ncpu) * 6 / 10))
  [ "$shards" -ge 1 ] || shards=1
  echo "$shards"
}

build_tests() { swift build --package-path "$package_dir" --build-tests --enable-code-coverage; }
if [ "${1:-}" = build ]; then build_tests; exit; fi

SHARDS="${FARDESK_SWIFT_SHARDS:-$(default_shards)}"
SECONDS_FILE="$repo_dir/trash/gate-stamps/swift-seconds.json"
mkdir -p "$(dirname "$SECONDS_FILE")"
# The logs of the shards stay in the gate's log folder; the coverage profiles (large) go when this script ends.
WORK="$(mktemp -d "${GATES_LOG_DIR:-$repo_dir/trash}/swift-shards.XXXXXX")"
trap 'delete_scratch "$WORK" "$WORK/profiles" profiles' EXIT

cd "$package_dir"
build_tests
node "$script_dir/lib/swift-shards.mjs" "$package_dir" "$SHARDS" "$WORK" "$SECONDS_FILE"

profdata="$WORK/profiles/merged.profdata"
xcrun llvm-profdata merge -sparse "$WORK"/profiles/*.profraw -o "$profdata"
bin_path="$(swift build --show-bin-path)"
test_binaries=()
while IFS= read -r file; do
  test_binaries+=("$file")
done < <(find "$bin_path" -maxdepth 4 -path '*.xctest/Contents/MacOS/*' -type f | sort)
[[ ${#test_binaries[@]} -gt 0 ]] || { echo "FAIL: no test binary found under $bin_path" >&2; exit 1; }
# llvm-cov takes the first binary as its argument and every other one as -object.
objects=("${test_binaries[0]}")
for file in ${test_binaries[@]+"${test_binaries[@]:1}"}; do objects+=(-object "$file"); done

source_files=()
while IFS= read -r file; do
  source_files+=("$file")
done < <(find "$sources_dir" -name '*.swift' -type f | sort)
[[ ${#source_files[@]} -gt 0 ]] || { echo "FAIL: no Swift files under $sources_dir" >&2; exit 1; }

echo
echo "Coverage for $sources_dir"
xcrun llvm-cov report "${objects[@]}" -instr-profile="$profdata" "${source_files[@]}"

summary="$(xcrun llvm-cov export -summary-only "${objects[@]}" -instr-profile="$profdata" "${source_files[@]}")"

failed=0
# Pragmatic floor (percent). Critical paths keep strong tests; glue and views are not chased.
FLOOR="$(gate_swift_floor)"
for metric in lines functions regions; do
  count="$(jq ".data[0].totals.$metric.count" <<<"$summary")"
  covered="$(jq ".data[0].totals.$metric.covered" <<<"$summary")"
  percent=$(( count == 0 ? 100 : covered * 100 / count ))
  echo "$metric: $covered / $count ($percent%)"
  if (( percent < FLOOR )); then
    echo "FAIL: $metric coverage $percent% is under the floor of $FLOOR%" >&2
    failed=1
  fi
done

if [[ "$failed" -ne 0 ]]; then
  exit 1
fi
echo "OK: coverage floor of $FLOOR% passed"
