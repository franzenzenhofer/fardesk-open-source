#!/usr/bin/env bash
# The app lane of scripts/gates.sh: the iPhone app and the Mac app build (unsigned; the iPhone app as debug and as release
# build), as somebody builds them who has just cloned the repository. The build runs in a copy in trash/app-gate with the
# example settings, so the checkout's own Xcode project and settings are neither read nor changed; what the last run
# built there is used again. trash/app-gate/built-from names the input files (hash of scripts/lib/gate-stamps.sh) of the
# three apps that lie there; it is missing while they are built and after a red run.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
COPY="$ROOT/trash/app-gate"
. "$ROOT/scripts/lib/gate-stamps.sh"
command -v xcodegen > /dev/null || { echo "app-gate: xcodegen is not installed (brew install xcodegen)" >&2; exit 1; }
xcodebuild -version > /dev/null 2>&1 || { echo "app-gate: xcodebuild does not run: install Xcode, then sudo xcode-select -s /Applications/Xcode.app" >&2; exit 1; }

[ ! -e "$COPY/built-from" ] || mv "$COPY/built-from" "$COPY/built-from.before"
INPUTS="$(gate_input_hash app)"
mkdir -p "$COPY/apps/Fardesk" "$COPY/packages/FardeskKit"
rsync -a --delete --exclude /Fardesk.xcodeproj --exclude '/Config/*.plist' --exclude /Config/Local.xcconfig "$ROOT/apps/Fardesk/" "$COPY/apps/Fardesk/"
rsync -a --delete --exclude /.build --exclude /.swiftpm --exclude '*.profraw' "$ROOT/packages/FardeskKit/" "$COPY/packages/FardeskKit/"
cp "$COPY/apps/Fardesk/Config/Local.example.xcconfig" "$COPY/apps/Fardesk/Config/Local.xcconfig"

# without_settings <command...>: xcodebuild fills a $(SETTING) of the Info.plist from the environment, so no FARDESK_
# variable of the caller may reach it.
without_settings() {
  local name
  local -a drop=()
  while IFS= read -r name; do drop+=(-u "$name"); done < <(compgen -e FARDESK_)
  env ${drop[@]+"${drop[@]}"} "$@"
}

build_app() { # <name> <configuration> <destination>
  local log="$COPY/$1.log" started=$SECONDS code=0
  without_settings xcodebuild -project Fardesk.xcodeproj -scheme Fardesk -configuration "$2" -destination "$3" \
    -derivedDataPath "$COPY/DerivedData-$1" CODE_SIGNING_ALLOWED=NO build > "$log" 2>&1 || code=$?
  echo "-- app build $1: $((SECONDS - started)) s (exit $code)"
  [ "$code" = 0 ] || { grep -E "error:|BUILD FAILED" "$log" | head -n 20 || true; tail -n 5 "$log"; }
  return "$code"
}

cd "$COPY/apps/Fardesk"
without_settings xcodegen generate > "$COPY/xcodegen.log" || { cat "$COPY/xcodegen.log"; exit 1; }
builds=()
build_app ios Debug 'generic/platform=iOS' & builds+=("$!")
build_app ios-release Release 'generic/platform=iOS' & builds+=("$!")
build_app macos Debug 'platform=macOS' & builds+=("$!")
code=0
for build in "${builds[@]}"; do wait "$build" || code=1; done
[ "$code" != 0 ] || printf '%s\n' "$INPUTS" > "$COPY/built-from"
exit "$code"
