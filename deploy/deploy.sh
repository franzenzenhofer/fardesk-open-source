#!/usr/bin/env bash
# Builds fardeskd and installs it on one machine.
# Usage: bash deploy/deploy.sh <ssh-host|local> <machine-name>
# Example: bash deploy/deploy.sh laptop "Laptop"
# The installed tarball stays next to dist/ as release.tgz: the daemon serves it (GET /v1/update/package) and installs a
# newer one it is given (POST /v1/machine/update), so machines can update each other without this script.
# The package is built by deploy/build-release.sh and signed there when FARDESK_PUBLISHER_KEY_COMMAND is set; its
# signature is installed next to it as release-signature.json (served as GET /v1/update/signature). Without the setting
# the package is installed unsigned, as before. FARDESK_RELEASE_PACKAGE_DIR installs a package that was made elsewhere
# (scripts/setup.sh: the publisher's signed package after its check) instead of building one.
# The launchd label is <FARDESK_BUNDLE_PREFIX>.fardeskd; the prefix comes from fardesk.env (see fardesk.env.example).
# The staging folder of the run goes to trash/ when the script ends.
set -euo pipefail

TARGET="${1:?usage: deploy.sh <ssh-host|local> <machine-name>}"
MACHINE_NAME="${2:?usage: deploy.sh <ssh-host|local> <machine-name>}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
. "$ROOT/scripts/lib/fardesk-env.sh"
fardesk_load_env
fardesk_require FARDESK_BUNDLE_PREFIX
FARDESK_LABEL="$(fardesk_label)"
REMOTE_DIR=".local/share/fardeskd"
STAGE="$(mktemp -d)"
TARBALL="$STAGE/package/release.tgz"
SIGNATURE="$STAGE/package/release-signature.json"
trap 'fardesk_trash "$STAGE"' EXIT

install_local() {
  mkdir -p "$HOME/$REMOTE_DIR"
  tar -xzf "$TARBALL" -C "$HOME/$REMOTE_DIR"
  cp "$TARBALL" "$HOME/$REMOTE_DIR/release.tgz"
  if [ -f "$SIGNATURE" ]; then cp "$SIGNATURE" "$HOME/$REMOTE_DIR/release-signature.json"; fi
  # Detached: the install restarts this machine's daemon, which ends a caller the daemon started (a Claude session).
  . "$ROOT/deploy/detach.sh"
  export FARDESK_LABEL FARDESK_SKIP_HOOKS="${FARDESK_SKIP_HOOKS:-}"
  run_detached "$(command -v node)" 600 "$STAGE/install.log" \
    /bin/bash "$HOME/$REMOTE_DIR/install-local.sh" "$MACHINE_NAME"
}

install_remote() {
  ssh "$TARGET" "mkdir -p ~/$REMOTE_DIR"
  scp -q "$TARBALL" "$TARGET:$REMOTE_DIR/release.tgz"
  if [ -f "$SIGNATURE" ]; then scp -q "$SIGNATURE" "$TARGET:$REMOTE_DIR/release-signature.json"; fi
  ssh "$TARGET" "tar -xzf ~/$REMOTE_DIR/release.tgz -C ~/$REMOTE_DIR"
  ssh "$TARGET" "FARDESK_LABEL='$FARDESK_LABEL' FARDESK_SKIP_HOOKS='${FARDESK_SKIP_HOOKS:-}' bash -l ~/$REMOTE_DIR/install-local.sh '$MACHINE_NAME'"
}

# FARDESK_RELEASE_PACKAGE_DIR (set by scripts/setup.sh): install the package in that folder (release.tgz and, when there,
# release-signature.json) as it is, instead of building one. setup.sh checked its signature before.
if [ -n "${FARDESK_RELEASE_PACKAGE_DIR:-}" ]; then
  [ -f "$FARDESK_RELEASE_PACKAGE_DIR/release.tgz" ] || { echo "deploy: $FARDESK_RELEASE_PACKAGE_DIR has no release.tgz" >&2; exit 1; }
  mkdir -p "$STAGE/package"
  cp "$FARDESK_RELEASE_PACKAGE_DIR/release.tgz" "$TARBALL"
  if [ -f "$FARDESK_RELEASE_PACKAGE_DIR/release-signature.json" ]; then cp "$FARDESK_RELEASE_PACKAGE_DIR/release-signature.json" "$SIGNATURE"; fi
  echo "installing the given release package (sha256 $(shasum -a 256 "$TARBALL" | cut -d' ' -f1)), not a build of this checkout"
else
  bash "$ROOT/deploy/build-release.sh" "$STAGE/package"
fi
if [ "$TARGET" = "local" ]; then install_local; else install_remote; fi
