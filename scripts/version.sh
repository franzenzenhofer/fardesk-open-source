#!/usr/bin/env bash
# The one version of Fardesk lives in VERSION (repo root). This script copies it everywhere else.
#   bash scripts/version.sh sync   write VERSION into the app (Version.xcconfig), the daemon and the CLI
#   bash scripts/version.sh bump   raise the patch number (1.8.1 -> 1.8.2), then sync
#   bash scripts/version.sh show   print it
#   bash scripts/version.sh set <x.y.z>        set a new version at the start of a release (must be higher), then sync
#   bash scripts/version.sh is-newer <x.y.z>   exit 0 only if VERSION is strictly higher than <x.y.z>
# Every release (TestFlight, owner deploy, public repo, npm) ships a version higher than the last one: SemVer 2.0.0
# items 3 and 11 (https://semver.org/#spec-item-3, https://semver.org/#spec-item-11). Breaking change: major;
# new feature: minor; fix only: patch.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FILE="$ROOT/VERSION"
APP="$ROOT/apps/Fardesk/Config/Version.xcconfig"
MANIFEST="$ROOT/daemon/fardeskd/package.json"
LOCKFILE="$ROOT/daemon/fardeskd/package-lock.json"
CLI="$ROOT/packages/FardeskKit/Sources/FardeskCLICore/FardeskCLI.swift"
FILES=("$APP" "$MANIFEST" "$LOCKFILE" "$CLI")
LOCK="$ROOT/trash/version.lock"
COMMITTING=0

version_error() { echo "version.sh: $*" >&2; exit 1; }

finish_sync() {
  local status=$? file name
  if [[ "$status" -ne 0 && "$COMMITTING" -eq 1 ]]; then
    for file in "${FILES[@]}"; do
      name="${file##*/}"
      # A missing draft was already moved into place.
      if [[ ! -e "$STAGE/next/$name" ]]; then
        mv -f "$STAGE/old/$name" "$file" ||
          echo "version.sh: could not restore $file; its backup is in $STAGE/old" >&2
      fi
    done
  fi
  mv "$LOCK" "$STAGE/lock" || version_error "could not release $LOCK"
}

start_sync() {
  mkdir -p "$ROOT/trash"
  STAGE="$(mktemp -d "$ROOT/trash/version-XXXXXX")"
  mkdir "$LOCK" || version_error "could not acquire $LOCK"
  trap finish_sync EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
  mkdir "$STAGE/old" "$STAGE/next"
  if [[ "$1" != sync ]]; then FILES+=("$FILE"); fi
}

stage_edit() {
  local file="$1" name="${1##*/}"
  sed -E "$2" "$STAGE/old/$name" > "$STAGE/next/$name"
}

check_version_line() {
  grep -Fx "$2" > /dev/null || version_error "version not written in $1"
}

sync_version() {
  local v="$1" file name lock_header
  for file in "${FILES[@]}"; do
    [[ -f "$file" && ! -L "$file" && -w "$file" && -w "${file%/*}" ]] || version_error "missing or not writable: $file"
    name="${file##*/}"
    cp -p "$file" "$STAGE/old/$name"
    cp -p "$STAGE/old/$name" "$STAGE/next/$name"
  done
  stage_edit "$APP" "s/^MARKETING_VERSION = .*/MARKETING_VERSION = $v/"
  stage_edit "$MANIFEST" "s/^  \"version\": \"[0-9.]+\",/  \"version\": \"$v\",/"
  stage_edit "$LOCKFILE" "1,10s/^(  \"version\": |      \"version\": )\"[0-9.]+\",/\1\"$v\",/"
  stage_edit "$CLI" "s/public static let version = \"[0-9.]+\"/public static let version = \"$v\"/"
  check_version_line "$APP" "MARKETING_VERSION = $v" < "$STAGE/next/${APP##*/}"
  check_version_line "$MANIFEST" "  \"version\": \"$v\"," < "$STAGE/next/${MANIFEST##*/}"
  lock_header="$(head -n 10 "$STAGE/next/${LOCKFILE##*/}")"
  check_version_line "$LOCKFILE" "  \"version\": \"$v\"," <<< "$lock_header"
  check_version_line "$LOCKFILE" "      \"version\": \"$v\"," <<< "$lock_header"
  grep -F "public static let version = \"$v\"" "$STAGE/next/${CLI##*/}" > /dev/null ||
    version_error "version not written in $CLI"

  if [[ "$v" != "$version" ]]; then printf '%s\n' "$v" > "$STAGE/next/VERSION"; fi
  COMMITTING=1
  for file in "${FILES[@]}"; do
    mv -f "$STAGE/next/${file##*/}" "$file" || version_error "could not replace $file"
  done
  COMMITTING=0
}

# is_newer <a> <b>: a > b, comparing major, minor and patch numerically (SemVer precedence, no pre-release part).
is_newer() {
  local -a a b
  IFS=. read -r -a a <<< "$1"
  IFS=. read -r -a b <<< "$2"
  for i in 0 1 2; do
    if (( 10#${a[i]} > 10#${b[i]} )); then return 0; fi
    if (( 10#${a[i]} < 10#${b[i]} )); then return 1; fi
  done
  return 1
}

case "${1:-show}" in sync | set | bump) start_sync "$1" ;; esac
version="$(tr -d '[:space:]' < "$FILE")"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "VERSION must be MAJOR.MINOR.PATCH, got '$version'" >&2; exit 1; }

case "${1:-show}" in
  show) echo "$version" ;;
  set)
    next="${2:-}"
    [[ "$next" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "usage: version.sh set MAJOR.MINOR.PATCH" >&2; exit 2; }
    is_newer "$next" "$version" || { echo "refusing: $next is not higher than $version" >&2; exit 1; }
    sync_version "$next"
    echo "set $version -> $next"
    ;;
  is-newer)
    other="${2:-}"
    [[ "$other" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "usage: version.sh is-newer MAJOR.MINOR.PATCH" >&2; exit 2; }
    is_newer "$version" "$other" || { echo "VERSION $version is not higher than $other: raise it first (bash scripts/version.sh bump, or set a new minor/major)" >&2; exit 1; }
    ;;
  sync) sync_version "$version"; echo "synced $version" ;;
  bump)
    next="${version%.*}.$(( ${version##*.} + 1 ))"
    sync_version "$next"
    echo "bumped $version -> $next"
    ;;
  *) echo "usage: version.sh show|sync|bump|set <x.y.z>|is-newer <x.y.z>" >&2; exit 1 ;;
esac
