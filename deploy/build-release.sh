#!/usr/bin/env bash
# Builds the release package of this checkout: <out-dir>/release.tgz, the tarball deploy.sh installs and the daemons hand
# each other (GET /v1/update/package). When FARDESK_PUBLISHER_KEY_COMMAND is set (fardesk.env), the package is signed
# into <out-dir>/release-signature.json (public/docs/RELEASE-SIGNING.md); without it the package stays unsigned and one
# line says so. The private key goes from that command through a pipe into the signer: never a file, never an
# environment variable, never a log line.
# Usage: bash deploy/build-release.sh <out-dir>     (out-dir: empty or new; needs npm ci in daemon/fardeskd)
set -euo pipefail

OUT="${1:?usage: build-release.sh <out-dir>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
. "$ROOT/scripts/lib/fardesk-env.sh"
fardesk_load_env
DAEMON="$ROOT/daemon/fardeskd"

# Every deploy file the target needs: the installer, the service templates and wrappers, the restart and swap helpers.
RELEASE_DEPLOY_FILES=(deploy/*.template deploy/fardeskd-run.zsh deploy/fardeskd-run.sh deploy/fardesk-config.sh deploy/delete-scratch.sh deploy/restart-service.sh
  deploy/detach.mjs deploy/detach.sh deploy/swap-launchd.sh deploy/with-result.sh)

mkdir -p "$OUT"
[ -z "$(ls -A "$OUT")" ] || { echo "build-release: $OUT is not empty" >&2; exit 1; }
OUT="$(cd "$OUT" && pwd)"
mkdir -p "$OUT/release/deploy"
# The build goes straight into an empty dist/, so no stale file is shipped and daemon/fardeskd/dist is never touched.
# A virtual root keeps source map paths independent of the checkout and package locations.
(cd "$DAEMON" && npx tsc -p tsconfig.build.json --outDir "$OUT/release/dist" --sourceRoot fardesk://source/)
cp "$DAEMON/package.json" "$DAEMON/package-lock.json" "$OUT/release/"
cp "$ROOT/deploy/install-local.sh" "$OUT/release/"
cp -R "$DAEMON/skills" "$OUT/release/"
(cd "$ROOT" && cp "${RELEASE_DEPLOY_FILES[@]}" "$OUT/release/deploy/")
COPYFILE_DISABLE=1 tar --no-xattrs -czf "$OUT/release.tgz" -C "$OUT/release" .
VERSION="$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).version' "$DAEMON/package.json")"

SHA="$(shasum -a 256 "$OUT/release.tgz" | cut -d' ' -f1)"

if [ -z "${FARDESK_PUBLISHER_KEY_COMMAND:-}" ]; then
  echo "release package $VERSION built, not signed: FARDESK_PUBLISHER_KEY_COMMAND is not set (sha256 $SHA)"
else
  # Written under a temporary name and renamed only when the whole pipe worked: a half signature never takes the real name.
  bash -c "$FARDESK_PUBLISHER_KEY_COMMAND" | (cd "$DAEMON" && node scripts/sign-release.mjs "$OUT/release.tgz" "$VERSION") > "$OUT/release-signature.json.part" \
    || { echo "build-release: signing failed (the key command or the signer, see above); the package has no signature" >&2; exit 1; }
  mv "$OUT/release-signature.json.part" "$OUT/release-signature.json"
  echo "release package $VERSION built and signed (sha256 $SHA)"
fi
