#!/usr/bin/env bash
# Usage: scripts/testflight.sh [ios|macos] [stage]   (default ios; macos ships the Mac app through TestFlight for Mac)
# Ships the Fardesk app to the internal TestFlight group: archive, upload, wait for processing,
# make sure the internal group and its tester exist. Never submits for review, no external testers.
# Without a stage it does everything. The stages let a release build while its tests run, both platforms side by side,
# and upload only when they are green:
#   number        prints the next build number (refuses a version this platform already has)
#   project       makes the Xcode project, once for both platforms
#   archive <n>   archives build n; nothing leaves this computer
#   upload        uploads the archived build of this version
#   finish        waits for Apple's processing, then the group and its tester
# Resumable: after a successful upload the version and the build number are stored in
# $FARDESK_BUILD_DIR/pending-build-<platform>; a re-run of the SAME version skips archive and upload and continues
# polling. A pending file of another version (or in the old format) is moved aside and ignored, so a new version always
# gets the already-released check and a fresh build. A build that ends INVALID or FAILED clears the pending file, so
# the next run builds again. Sourced (by the tests) the script only defines its functions.
set -euo pipefail
# Build output must stay world-readable: App Store Connect refuses a macOS installer package with files only the
# owner can read ("only readable by the root user", 409). Secret files are written with explicit modes below.
umask 022

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
APP_DIR="$REPO_ROOT/apps/Fardesk"
GROUP_NAME="Fardesk Internal"
POLL_SECONDS=30
POLL_LIMIT=60

# The App Store Connect ids come from the environment or fardesk.env; nothing has a default.
. "$SCRIPT_DIR/lib/fardesk-env.sh"
fardesk_load_env
fardesk_require ASC_APP_ID ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_PATH FARDESK_TEAM_ID FARDESK_BUNDLE_PREFIX || exit 1
APP_ID="$ASC_APP_ID"
TEAM_ID="$FARDESK_TEAM_ID"
export ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_PATH
BUILD_DIR="${FARDESK_BUILD_DIR:-${TMPDIR:-/tmp}/fardesk-build}"
BUILD_DIR="${BUILD_DIR%/}"
# Build products between releases; one folder per platform, because two builds in one folder lock each other out.
DERIVED_DATA_ROOT="${FARDESK_DERIVED_DATA:-$HOME/Library/Developer/Xcode/DerivedData}"

log() { printf '[testflight] %s\n' "$*"; }
die() { fardesk_die '[testflight] ERROR: ' "$*"; }

PLATFORM="${1:-ios}"
case "$PLATFORM" in
  ios) ARCHIVE_DESTINATION='generic/platform=iOS'; ASC_PLATFORM=IOS; ALTOOL_PLATFORM=ios ;;
  macos) ARCHIVE_DESTINATION='generic/platform=macOS'; ASC_PLATFORM=MAC_OS; ALTOOL_PLATFORM=macos ;;
  *) die "platform must be ios or macos, got $PLATFORM" ;;
esac
PENDING_FILE="$BUILD_DIR/pending-build-$PLATFORM"
ARCHIVED_FILE="$BUILD_DIR/archived-build-$PLATFORM"
# Logs and request bodies of this platform: both platforms can run at the same time.
WORK_DIR="$BUILD_DIR/$PLATFORM"
RELEASE_VERSION="$(tr -d '[:space:]' < "$REPO_ROOT/VERSION")"
ASC_PAGE_LIMIT=50

# asc METHOD PATH [BODY_FILE]: prints the JSON response on stdout and nothing else. What asc.mjs says on stderr (the
# retry notices) goes to this script's stderr, on success and on failure; on failure the error body is shown there too.
asc() {
  local out code=0 notices="$WORK_DIR/asc-stderr.log"
  mkdir -p "$WORK_DIR"
  out="$(bash "$SCRIPT_DIR/asc-env.sh" "$@" 2> "$notices")" || code=$?
  [[ ! -s "$notices" ]] || cat "$notices" >&2
  if [[ "$code" -ne 0 ]]; then
    printf '%s\n' "$out" >&2
    die "ASC API call failed: $1 $2"
  fi
  printf '%s\n' "$out"
}

auth_flags() {
  AUTH_FLAGS=(-allowProvisioningUpdates -authenticationKeyPath "$ASC_KEY_PATH"
    -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID")
}

# The highest build number of the app over ALL pages of builds (App Store Connect pages its answers; links.next is the
# absolute address of the next page, so only its path and query are used).
next_build_number() {
  local path="/v1/builds?filter%5Bapp%5D=$APP_ID&limit=200" page highest=0 pages=0 page_highest
  while [[ -n "$path" ]]; do
    pages=$((pages + 1))
    [[ "$pages" -le "$ASC_PAGE_LIMIT" ]] || die "more than $ASC_PAGE_LIMIT pages of builds: refusing to guess the next build number"
    page="$(asc GET "$path")"
    page_highest="$(jq '[.data[].attributes.version | tonumber] | max // 0' <<< "$page")"
    [[ "$page_highest" -le "$highest" ]] || highest="$page_highest"
    path="$(jq -r '.links.next // empty' <<< "$page" | sed -E 's#^https?://[^/]+##')"
  done
  echo $((highest + 1))
}

write_export_options() {
  local plist="$WORK_DIR/ExportOptions.plist"
  printf '%s\n' '<?xml version="1.0" encoding="UTF-8"?>' \
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">' \
    '<plist version="1.0"><dict>' \
    '<key>method</key><string>app-store-connect</string>' \
    '<key>destination</key><string>export</string>' \
    "<key>teamID</key><string>$TEAM_ID</string>" \
    '<key>signingStyle</key><string>automatic</string>' \
    '<key>manageAppVersionAndBuildNumber</key><false/>' \
    '<key>uploadSymbols</key><true/>' \
    '</dict></plist>' > "$plist"
  plutil -lint "$plist" > /dev/null
}

make_project() { (cd "$APP_DIR" && xcodegen generate) > "$WORK_DIR/xcodegen.log" 2>&1 || { tail -20 "$WORK_DIR/xcodegen.log" >&2; die "xcodegen failed"; }; }

archive_app() {
  local number="$1"
  log "archiving $PLATFORM build $number"
  xcodebuild archive -project "$APP_DIR/Fardesk.xcodeproj" -scheme Fardesk \
    -destination "$ARCHIVE_DESTINATION" -archivePath "$BUILD_DIR/Fardesk-$number.xcarchive" \
    -derivedDataPath "$DERIVED_DATA_ROOT/fardesk-testflight-$PLATFORM" \
    CURRENT_PROJECT_VERSION="$number" FARDESK_BUNDLE_PREFIX="$FARDESK_BUNDLE_PREFIX" FARDESK_TEAM_ID="$FARDESK_TEAM_ID" "${AUTH_FLAGS[@]}" > "$WORK_DIR/archive.log" 2>&1 \
    || { tail -40 "$WORK_DIR/archive.log" >&2; die "archive failed, see $WORK_DIR/archive.log"; }
  check_archive_has_no_tailnet_address "$BUILD_DIR/Fardesk-$number.xcarchive/Products/Applications/Fardesk.app"
}

# The build that is about to be uploaded holds no tailnet address anywhere in the app folder (ticket 63).
check_archive_has_no_tailnet_address() {
  local app="$1"
  [[ -d "$app" ]] || die "the archive holds no app at $app"
  bash "$SCRIPT_DIR/check-app-tailnet.sh" "$app" || die "the archive holds a tailnet address, not uploading"
}

# Export to a local file, then upload it with altool. Xcode's own upload first asks App Store Connect for the
# app's versions with a query that answered HTTP 500 for this app on 2026-11-17 (UNEXPECTED_ERROR), while
# altool's upload does not depend on it.
export_and_upload() {
  local number="$1" package
  log "exporting and uploading build $number"
  write_export_options
  # Xcode shells out to rsync -E; Homebrew's rsync earlier in PATH rejects that flag ("Copy failed").
  PATH="/usr/bin:/bin:/usr/sbin:/sbin:$PATH" xcodebuild -exportArchive -archivePath "$BUILD_DIR/Fardesk-$number.xcarchive" \
    -exportPath "$BUILD_DIR/export-$number" -exportOptionsPlist "$WORK_DIR/ExportOptions.plist" \
    "${AUTH_FLAGS[@]}" > "$WORK_DIR/export.log" 2>&1 \
    || { tail -40 "$WORK_DIR/export.log" >&2; die "export failed, see $WORK_DIR/export.log"; }
  package="$(find "$BUILD_DIR/export-$number" -maxdepth 1 \( -name '*.ipa' -o -name '*.pkg' \) | head -1)"
  [[ -n "$package" ]] || die "export wrote no .ipa or .pkg in $BUILD_DIR/export-$number"
  upload_package "$package"
}

# altool reads the API key only from a private_keys folder, under the name AuthKey_<id>.p8.
upload_package() {
  local package="$1" keys="$HOME/.private_keys"
  mkdir -p "$keys" && chmod 700 "$keys"
  [[ -f "$keys/AuthKey_$ASC_KEY_ID.p8" ]] || install -m 600 "$ASC_KEY_PATH" "$keys/AuthKey_$ASC_KEY_ID.p8"
  xcrun altool --upload-app -f "$package" -t "$ALTOOL_PLATFORM" --apiKey "$ASC_KEY_ID" --apiIssuer "$ASC_ISSUER_ID" \
    > "$WORK_DIR/upload.log" 2>&1 || { tail -20 "$WORK_DIR/upload.log" >&2; die "upload failed, see $WORK_DIR/upload.log"; }
  grep -q "UPLOAD SUCCEEDED" "$WORK_DIR/upload.log" || die "altool did not report UPLOAD SUCCEEDED, see $WORK_DIR/upload.log"
}

build_json() {
  asc GET "/v1/builds?filter%5Bapp%5D=$APP_ID&filter%5Bversion%5D=$1&filter%5BpreReleaseVersion.platform%5D=$ASC_PLATFORM&limit=1"
}

wait_for_processing() {
  local number="$1" state attempt
  for ((attempt = 1; attempt <= POLL_LIMIT; attempt++)); do
    state="$(build_json "$number" | jq -r '.data[0].attributes.processingState // "NOT_VISIBLE_YET"')"
    log "build $number processingState=$state ($attempt/$POLL_LIMIT)"
    case "$state" in
      VALID) return 0 ;;
      INVALID | FAILED)
        set_pending_aside "failed-build" "build $number ended in $state"
        die "build $number processing ended in $state: the pending build is cleared, the next run builds again" ;;
    esac
    sleep "$POLL_SECONDS"
  done
  die "build $number not VALID after $((POLL_LIMIT * POLL_SECONDS)) seconds"
}

set_export_compliance() {
  local number="$1" id uses body="$WORK_DIR/build-patch.json"
  id="$(build_json "$number" | jq -r '.data[0].id')"
  uses="$(build_json "$number" | jq -r '.data[0].attributes.usesNonExemptEncryption')"
  [[ "$uses" == "null" ]] || return 0
  jq -n --arg id "$id" '{data:{type:"builds",id:$id,attributes:{usesNonExemptEncryption:false}}}' > "$body"
  asc PATCH "/v1/builds/$id" "$body" > /dev/null
  log "set usesNonExemptEncryption=false on build $number"
}

ensure_group() {
  local id body="$WORK_DIR/group-create.json"
  id="$(asc GET "/v1/apps/$APP_ID/betaGroups?limit=200" \
    | jq -r --arg n "$GROUP_NAME" '[.data[] | select(.attributes.name == $n and .attributes.isInternalGroup == true)][0].id // empty')"
  if [[ -z "$id" ]]; then
    jq -n --arg n "$GROUP_NAME" --arg app "$APP_ID" '{data:{type:"betaGroups",
      attributes:{name:$n,isInternalGroup:true,hasAccessToAllBuilds:true},
      relationships:{app:{data:{type:"apps",id:$app}}}}}' > "$body"
    id="$(asc POST /v1/betaGroups "$body" | jq -r '.data.id')"
  fi
  echo "$id"
}

account_holder_file() {
  local file="$WORK_DIR/account-holder.json"
  asc GET "/v1/users?limit=200" | jq '[.data[] | select(.attributes.roles | index("ACCOUNT_HOLDER"))][0].attributes
    | {email:.username, firstName, lastName}' > "$file"
  [[ "$(jq -r '.email // empty' "$file")" != "" ]] || die "no ACCOUNT_HOLDER user found"
  echo "$file"
}

tester_id_in_file() {
  jq -r --slurpfile holder "$1" '[.data[] | select(.attributes.email == $holder[0].email)][0].id // empty'
}

create_tester_in_group() {
  local group="$1" holder="$2" body="$WORK_DIR/tester.json"
  jq --arg g "$group" '{data:{type:"betaTesters",attributes:.,
    relationships:{betaGroups:{data:[{type:"betaGroups",id:$g}]}}}}' "$holder" > "$body"
  asc POST /v1/betaTesters "$body" > /dev/null
}

add_tester_to_group() {
  local group="$1" tester="$2" body="$WORK_DIR/tester-link.json"
  jq -n --arg t "$tester" '{data:[{type:"betaTesters",id:$t}]}' > "$body"
  asc POST "/v1/betaGroups/$group/relationships/betaTesters" "$body" > /dev/null
}

# Tester records are per app, so only this app's testers count (the holder is a tester of other apps).
ensure_tester() {
  local group="$1" holder member existing
  holder="$(account_holder_file)"
  member="$(asc GET "/v1/betaGroups/$group/betaTesters?limit=200" | tester_id_in_file "$holder")"
  [[ -z "$member" ]] || return 0
  existing="$(asc GET "/v1/betaTesters?filter%5Bapps%5D=$APP_ID&limit=200" | tester_id_in_file "$holder")"
  if [[ -z "$existing" ]]; then
    create_tester_in_group "$group" "$holder"
  else
    add_tester_to_group "$group" "$existing"
  fi
}

print_summary() {
  local number="$1" group="$2" state testers
  state="$(build_json "$number" | jq -r '.data[0].attributes.processingState')"
  testers="$(asc GET "/v1/betaGroups/$group/betaTesters?limit=200" | jq '.data | length')"
  log "platform: $PLATFORM"
  log "build number: $number"
  log "processing state: $state"
  log "group: $GROUP_NAME"
  log "tester count: $testers"
}

# Every release ships a higher version (scripts/version.sh): a marketing version that already has a build on this
# platform was released before, so a new upload needs a higher VERSION first. Resuming our own upload is exempt.
require_unreleased_version() {
  local version="$RELEASE_VERSION" count
  count="$(asc GET "/v1/preReleaseVersions?filter%5Bapp%5D=$APP_ID&filter%5Bversion%5D=$version&filter%5Bplatform%5D=$ASC_PLATFORM&include=builds&limit=1" \
    | jq '[.data[]?.relationships.builds.data[]?] | length')"
  [[ "$count" == 0 ]] || die "version $version already has a $PLATFORM build in TestFlight: raise VERSION first (bash scripts/version.sh bump, or a new minor/major)"
  log "version $version has no $PLATFORM build yet"
}

# The pending file says "<version> <build number>". Nothing is deleted: a file that no longer applies is moved aside
# into the build folder under KIND with a time stamp.
set_pending_aside() {
  local kind="$1" reason="$2"
  [[ -f "$PENDING_FILE" ]] || return 0
  mv "$PENDING_FILE" "$BUILD_DIR/$kind-$PLATFORM-$(date +%Y%m%d-%H%M%S)"
  log "pending build set aside ($reason)" >&2
}

# The build number of an upload of THIS version that is waiting for processing; empty when there is none.
pending_build_number() {
  local version number extra
  [[ -f "$PENDING_FILE" ]] || return 0
  read -r version number extra < "$PENDING_FILE" || true
  if [[ "$version" == "$RELEASE_VERSION" && "$number" =~ ^[0-9]+$ && -z "$extra" ]]; then
    echo "$number"
    return 0
  fi
  set_pending_aside "stale-pending-build" "it is for version ${version:-unknown}, this is $RELEASE_VERSION"
}

# The archived file says "<version> <build number>", like the pending file.
archive_stage() {
  local number="$1"
  [[ "$number" =~ ^[0-9]+$ ]] || die "archive needs a build number, got '$number'"
  archive_app "$number"
  echo "$RELEASE_VERSION $number" > "$ARCHIVED_FILE"
}

upload_stage() {
  local version="" number=""
  [[ ! -f "$ARCHIVED_FILE" ]] || read -r version number < "$ARCHIVED_FILE"
  [[ "$version" == "$RELEASE_VERSION" ]] || die "no archived $PLATFORM build of version $RELEASE_VERSION: run the archive stage first"
  export_and_upload "$number"
  mv "$ARCHIVED_FILE" "$PENDING_FILE"
}

next_number_stage() {
  require_unreleased_version >&2
  next_build_number
}

finish_stage() {
  local number group
  number="$(pending_build_number)"
  [[ -n "$number" ]] || die "no uploaded $PLATFORM build of version $RELEASE_VERSION waits for processing"
  wait_for_processing "$number"
  set_export_compliance "$number"
  group="$(ensure_group)"
  ensure_tester "$group"
  print_summary "$number" "$group"
  mv "$PENDING_FILE" "$BUILD_DIR/last-shipped-build-$PLATFORM"
  log "version: $(bash "$SCRIPT_DIR/version.sh" show)"
}

all_stages() {
  local number
  number="$(pending_build_number)"
  if [[ -n "$number" ]]; then
    log "build $number of version $RELEASE_VERSION already uploaded, resuming at processing"
  else
    number="$(next_number_stage)"
    make_project
    archive_stage "$number"
    upload_stage
  fi
  finish_stage
}

main() {
  [[ -f "$ASC_KEY_PATH" ]] || die "missing API key file $ASC_KEY_PATH"
  mkdir -p "$WORK_DIR" && chmod 700 "$BUILD_DIR"   # holds the account holder file and API answers: owner only
  auth_flags
  case "${1:-all}" in
    all) all_stages ;;
    number) next_number_stage ;;
    project) make_project ;;
    archive) archive_stage "${2:-}" ;;
    upload) upload_stage ;;
    finish) finish_stage ;;
    *) die "unknown stage $1: number, project, archive <n>, upload or finish" ;;
  esac
}
# The version is set on purpose at the start of a release (scripts/version.sh set <x.y.z>, major for a breaking
# change, minor for features, patch for fixes) and the same version ships on every platform of that release. This
# script only checks it (require_unreleased_version); it never bumps.

[[ "${BASH_SOURCE[0]}" != "$0" ]] || main "${@:2}"
