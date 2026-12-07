#!/usr/bin/env bash
# Updates Fardesk on THIS computer from the GitHub repository it was installed from: fetch, move the checkout to the
# newest commit of the branch (or to a tag), then rebuild and reinstall with scripts/setup.sh --update. No package
# registry is involved. `fardeskd update [branch-or-tag]` runs this script.
# Usage: bash scripts/update.sh [<branch or tag>]      (default: main)
# A checkout with local changes is never touched: the script stops and says so.
#
# Signed packages (public/docs/RELEASE-SIGNING.md, "Install from the repository"): while the installed daemon trusts a
# publisher key, the version the branch or tag names (its VERSION file) installs only as the publisher's signed package
# from the release source (FARDESK_RELEASE_SOURCE), checked by that daemon before the checkout moves. A refusal leaves the
# checkout and the install as they were. Without a trusted key nothing changes: setup.sh builds the checkout as before
# and says in one line that nothing was verified.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REF="${1:-main}"
REMOTE="origin"
INSTALL_DIR="${FARDESK_INSTALL_DIR:-$HOME/.local/share/fardeskd}"
# shellcheck source=lib/signed-release.sh
. "$ROOT/scripts/lib/signed-release.sh"

cd "$ROOT"
git rev-parse --is-inside-work-tree > /dev/null 2>&1 || { echo "ERROR    $ROOT is not a git checkout: install from a clone of the repository (git clone, then bash scripts/setup.sh)" >&2; exit 1; }
[[ -z "$(git status --porcelain)" ]] || { echo "ERROR    $ROOT has local changes: commit or stash them first, nothing was updated" >&2; exit 1; }

# Asked before anything is fetched: the keys of the daemon this computer runs, never keys the remote serves next.
SIGNED=0
trust=0
release_trust "$INSTALL_DIR" "$ROOT" || trust=$?
case "$trust" in
  0) SIGNED=1 ;;
  3) ;;
  *) echo "ERROR    the publisher keys this computer trusts could not be read, nothing was updated: $RELEASE_LINE" >&2; exit 1 ;;
esac

before="$(git rev-parse HEAD)"
git fetch --quiet --tags "$REMOTE"
if git rev-parse -q --verify "refs/tags/$REF^{commit}" > /dev/null; then
  TARGET="refs/tags/$REF"
else
  git rev-parse -q --verify "refs/remotes/$REMOTE/$REF^{commit}" > /dev/null || { echo "ERROR    $REF is neither a tag nor a branch of $REMOTE" >&2; exit 1; }
  TARGET="refs/remotes/$REMOTE/$REF"
fi

if [[ "$SIGNED" -eq 1 ]]; then
  # FARDESK_RELEASE_SOURCE may also be set in fardesk.env (the environment wins).
  # shellcheck source=lib/fardesk-env.sh
  . "$ROOT/scripts/lib/fardesk-env.sh"
  fardesk_load_env
  WANTED="$(git show "$TARGET:VERSION" 2> /dev/null | tr -d '[:space:]')" || WANTED=""
  mkdir -p "$ROOT/trash"
  PACKAGE_DIR="$(mktemp -d "$ROOT/trash/release-XXXXXX")"
  # A ref named on purpose may be older than the installed version (the owner's way back); the default branch may not.
  ALLOW=()
  [[ $# -ge 1 ]] && ALLOW=(--allow-older)
  source="$(release_source "$ROOT" 2>&1)" ||
    { echo "ERROR    the signed package of $REF has no source, nothing was updated: $source" >&2; exit 1; }
  reason="$(release_fetch "$source" "$WANTED" "$PACKAGE_DIR" 2>&1)" ||
    { echo "ERROR    the signed package of $REF could not be fetched, nothing was updated: $reason" >&2; exit 1; }
  release_verify "$PACKAGE_DIR" "$WANTED" ${ALLOW[@]+"${ALLOW[@]}"} ||
    { echo "ERROR    the package of version $WANTED was not installed, nothing was updated: $RELEASE_LINE" >&2; exit 1; }
  echo "$RELEASE_LINE (the publisher's package from the release source; the checkout is not built)"
fi

if [[ "$TARGET" == refs/tags/* ]]; then
  git checkout --quiet --detach "$TARGET"
else
  git checkout --quiet "$REF" 2> /dev/null || git checkout --quiet -b "$REF" "$REMOTE/$REF"
  git merge --quiet --ff-only "$REMOTE/$REF" || { echo "ERROR    $REF cannot be fast-forwarded to $REMOTE/$REF: nothing was updated" >&2; exit 1; }
fi
after="$(git rev-parse HEAD)"

if [[ "$before" == "$after" ]]; then
  echo "checkout is already at ${after:0:7} (version $(tr -d '[:space:]' < VERSION)); reinstalling it anyway so the service matches"
else
  echo "checkout moved from ${before:0:7} to ${after:0:7} (version $(tr -d '[:space:]' < VERSION))"
fi
[[ "$SIGNED" -eq 1 ]] && exec bash "$ROOT/scripts/setup.sh" --update --package "$PACKAGE_DIR"
exec bash "$ROOT/scripts/setup.sh" --update
