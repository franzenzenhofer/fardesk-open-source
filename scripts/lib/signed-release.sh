#!/usr/bin/env bash
# Sourced by scripts/update.sh and scripts/setup.sh: the signed release package of one version, for an install from the
# repository (public/docs/RELEASE-SIGNING.md, "Install from the repository"). A script never checks a signature itself:
# the check is the daemon's own (`fardeskd release-check`), the same rules that check a package posted to
# POST /v1/machine/update. Those rules are plain Node modules that import only `node:` modules
# (daemon/fardeskd/src/update/*.mjs), so a first install runs the checkout's own copy with plain `node`: no `npm ci`,
# no tsx, no registry code runs before the signature is checked.
#
#   release_trust <install dir> <checkout>        Which publisher keys does this computer trust? Asked of the installed
#                                                 daemon when it knows release-check (the keys this computer runs with), else
#                                                 of the checkout's own release-check.mjs (a first install; no npm ci needed).
#                                                 0: at least one key; 3: none; 1: the keys could not be read. RELEASE_LINE: why.
#   release_source <checkout>                     prints the release source: FARDESK_RELEASE_SOURCE when set, else the
#                                                 GitHub release downloads of the checkout's origin remote
#   release_fetch <source> <version> <out dir>    copies the package of the version and its signature into out dir
#   release_verify <dir> <version> [--allow-older] the daemon of release_trust checks dir/release.tgz with
#                                                 dir/release-signature.json; 0: verified, else refused. RELEASE_LINE: its words.
#
# The release source is FARDESK_RELEASE_SOURCE (the environment, or fardesk.env) when it is set. Without it, the
# publisher's packages come from the assets of the GitHub release named after the version, on the repository the
# checkout was cloned from (decided by the owner on 2026-12-07): a public install needs no setting.

RELEASE_CHECK_MODE=""
RELEASE_CHECK_TARGET=""
RELEASE_LINE=""

# release_check ARGS...: `fardeskd release-check ARGS...` of the daemon release_trust chose. Paths must be absolute.
release_check() {
  case "$RELEASE_CHECK_MODE" in
    installed) node "$RELEASE_CHECK_TARGET" release-check "$@" ;;
    checkout) node "$RELEASE_CHECK_TARGET/src/update/release-check.mjs" "$@" ;;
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
  if [[ -f "$checkout/daemon/fardeskd/src/update/release-check.mjs" ]]; then
    code=0
    release_answer checkout "$checkout/daemon/fardeskd" || code=$?
    [[ "$code" -eq 2 ]] && code=1
    return "$code"
  fi
  RELEASE_CHECK_MODE=""
  RELEASE_LINE="no daemon on this computer can check a signature (no installed daemon knows release-check, and this checkout has no src/update/release-check.mjs)"
  return 3
}

# release_github_downloads <remote url>: the GitHub release download base of a github.com remote (https or ssh form),
# for example https://github.com/<owner>/<repo>/releases/download. Fails for any other remote.
release_github_downloads() {
  local url="$1" path
  case "$url" in
    https://github.com/*) path="${url#https://github.com/}" ;;
    git@github.com:*) path="${url#git@github.com:}" ;;
    ssh://git@github.com/*) path="${url#ssh://git@github.com/}" ;;
    *) return 1 ;;
  esac
  path="${path%/}"
  path="${path%.git}"
  [[ "$path" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || return 1
  printf 'https://github.com/%s/releases/download\n' "$path"
}

release_source() {
  local checkout="$1" remote
  if [[ -n "${FARDESK_RELEASE_SOURCE:-}" ]]; then printf '%s\n' "$FARDESK_RELEASE_SOURCE"; return 0; fi
  remote="$(git -C "$checkout" remote get-url origin 2> /dev/null)" || {
    echo "no release source: FARDESK_RELEASE_SOURCE is not set and the checkout $checkout has no origin remote" >&2
    return 1
  }
  release_github_downloads "$remote" || {
    echo "no release source: FARDESK_RELEASE_SOURCE is not set and the origin remote ($remote) is not a GitHub repository" >&2
    return 1
  }
}

# The biggest package a download may be: the daemon refuses a larger one anyway (MAX_UPDATE_PACKAGE_BYTES in
# daemon/fardeskd/src/update/releaseFiles.mjs, install-path.bats keeps them equal). A package is about 2 MB.
RELEASE_MAX_BYTES=20000000

# release_download URL FILE: one https download, redirects only to https, size limited. Returns 4 on HTTP 404.
release_download() {
  local url="$1" file="$2" status code=0 bytes
  status="$(curl --proto '=https' --proto-redir '=https' --fail --location --silent --show-error \
    --max-filesize "$RELEASE_MAX_BYTES" --connect-timeout 20 --max-time 300 \
    --write-out '%{http_code}' --output "$file.part" "$url")" || code=$?
  if [[ "$code" -eq 0 && "$status" == 2[0-9][0-9] ]]; then
    # Older curl versions only enforce --max-filesize when the server sends Content-Length.
    if bytes="$(wc -c < "$file.part")" && [[ "$bytes" -le "$RELEASE_MAX_BYTES" ]]; then
      mv "$file.part" "$file"
      return $?
    fi
    echo "could not confirm the download is within $RELEASE_MAX_BYTES bytes: $url" >&2
  elif [[ "$code" -eq 0 ]]; then
    echo "unexpected HTTP status $status: $url" >&2
  fi
  if [[ -e "$file.part" ]]; then mv "$file.part" "$file.failed" || return 1; fi
  if [[ "$code" -eq 22 && "$status" == 404 ]]; then return 4; fi
  return 1
}

# release_fetch: the one place that knows where a package comes from: a local folder, a file:// URL or an https:// URL,
# laid out as <source>/<version>/release.tgz and <source>/<version>/release-signature.json. That is the layout the
# publisher's release keeps its packages in, and the layout of a GitHub release download URL
# (.../releases/download/<tag>/<file>, the tag named after its version). A missing signature is not an error here:
# the check refuses it with its own reason.
release_fetch() {
  local source="$1" version="$2" out="$3" folder code=0
  [[ -n "$source" ]] || { echo "no release source is set: FARDESK_RELEASE_SOURCE names the folder, file:// or https:// URL that holds <version>/release.tgz and its release-signature.json" >&2; return 1; }
  # The version becomes part of a path: one plain version, never a path of its own.
  [[ "$version" =~ ^[0-9][0-9A-Za-z.+-]{0,63}$ ]] || { echo "\"$version\" is not a release version" >&2; return 1; }
  case "$source" in
    https://*)
      source="${source%/}"
      release_download "$source/$version/release.tgz" "$out/release.tgz" ||
        { echo "the release source has no package of version $version (download of $source/$version/release.tgz failed)" >&2; return 1; }
      release_download "$source/$version/release-signature.json" "$out/release-signature.json" || code=$?
      # The signature check reports a missing signature when the source returned 404.
      if [[ "$code" -ne 0 && "$code" -ne 4 ]]; then
        echo "download of $source/$version/release-signature.json failed" >&2
        return 1
      fi
      return 0
      ;;
    file://*) folder="${source#file://}" ;;
    *://*) echo "the release source $source is not supported: only a local folder, a file:// or an https:// URL" >&2; return 1 ;;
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
