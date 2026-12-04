#!/usr/bin/env bash
# Sourced by scripts/update.sh and scripts/setup.sh: the signed release package of one version, for an install from the
# repository (public/docs/RELEASE-SIGNING.md, "Install from the repository"). A script never checks a signature itself:
# the check is the daemon's own (`fardeskd release-check`, daemon/fardeskd/src/update/releaseCheck.ts), the same code
# that checks a package posted to POST /v1/machine/update.
#
#   release_trust <install dir> <checkout>        Which publisher keys does this computer trust? Asked of the installed
#                                                 daemon when it knows release-check (the keys this computer runs with), else
#                                                 of the checkout's own source (a first install; needs npm ci there).
#                                                 0: at least one key; 3: none; 1: the keys could not be read. RELEASE_LINE: why.
#   release_fetch <source> <version> <out dir>    copies the package of the version and its signature into out dir
#   release_verify <dir> <version> [--allow-older] the daemon of release_trust checks dir/release.tgz with
#                                                 dir/release-signature.json; 0: verified, else refused. RELEASE_LINE: its words.
#
# The release source is FARDESK_RELEASE_SOURCE (the environment, or fardesk.env for setup.sh). Where the publisher's
# packages will live for everybody is not decided yet (the plan's open question 2: assets of the public release tag).

RELEASE_CHECK_MODE=""
RELEASE_CHECK_TARGET=""
RELEASE_LINE=""

# release_check ARGS...: `fardeskd release-check ARGS...` of the daemon release_trust chose. Paths must be absolute.
release_check() {
  case "$RELEASE_CHECK_MODE" in
    installed) node "$RELEASE_CHECK_TARGET" release-check "$@" ;;
    checkout) (cd "$RELEASE_CHECK_TARGET" && ./node_modules/.bin/tsx src/main.ts release-check "$@") ;;
    *) return 2 ;;
  esac
}

# release_answer MODE TARGET: asks that daemon; sets RELEASE_LINE, returns 0, 3, 1, or 2 for a daemon older than the command.
release_answer() {
  local code=0
  RELEASE_CHECK_MODE="$1"
  RELEASE_CHECK_TARGET="$2"
  RELEASE_LINE="$(release_check 2>&1)" || code=$?
  case "$code" in 0 | 2 | 3) return "$code" ;; *) return 1 ;; esac
}

release_trust() {
  local install="$1" checkout="$2" code=0
  if [[ -f "$install/dist/main.js" ]]; then
    release_answer installed "$install/dist/main.js" || code=$?
    [[ "$code" -eq 2 ]] || return "$code"
  fi
  if [[ -x "$checkout/daemon/fardeskd/node_modules/.bin/tsx" ]]; then
    code=0
    release_answer checkout "$checkout/daemon/fardeskd" || code=$?
    [[ "$code" -eq 2 ]] && code=1
    return "$code"
  fi
  RELEASE_CHECK_MODE=""
  RELEASE_LINE="no daemon on this computer can check a signature (no installed daemon knows release-check, and this checkout has no npm ci)"
  return 3
}

# release_fetch: the one place that knows where a package comes from. Today a local folder or a file:// URL, laid out as
# <source>/<version>/release.tgz and <source>/<version>/release-signature.json: the layout the publisher's release keeps
# its packages in, and the layout of a GitHub release download URL (.../releases/download/<tag>/<file>) once a tag is
# named after its version. A missing signature is not an error here: the check refuses it with its own reason.
release_fetch() {
  local source="$1" version="$2" out="$3" folder
  [[ -n "$source" ]] || { echo "no release source is set: FARDESK_RELEASE_SOURCE names the folder (or file:// URL) that holds <version>/release.tgz and its release-signature.json" >&2; return 1; }
  # The version becomes part of a path: one plain version, never a path of its own.
  [[ "$version" =~ ^[0-9][0-9A-Za-z.+-]{0,63}$ ]] || { echo "\"$version\" is not a release version" >&2; return 1; }
  case "$source" in
    file://*) folder="${source#file://}" ;;
    *://*) echo "the release source $source is not supported: only a local folder or a file:// URL so far" >&2; return 1 ;;
    *) folder="$source" ;;
  esac
  [[ "$folder" == /* ]] || { echo "the release source $source is not an absolute path" >&2; return 1; }
  [[ -f "$folder/$version/release.tgz" ]] || { echo "the release source has no package of version $version ($folder/$version/release.tgz is missing)" >&2; return 1; }
  cp "$folder/$version/release.tgz" "$out/release.tgz" || return 1
  if [[ -f "$folder/$version/release-signature.json" ]]; then cp "$folder/$version/release-signature.json" "$out/release-signature.json" || return 1; fi
}

release_verify() {
  local dir version code=0
  dir="$(cd "$1" && pwd)" || return 1
  version="$2"
  shift 2
  RELEASE_LINE="$(release_check "$dir/release.tgz" "$dir/release-signature.json" --expect-version "$version" ${1+"$@"} 2>&1)" || code=$?
  return "$code"
}
