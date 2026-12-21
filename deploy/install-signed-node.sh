#!/usr/bin/env bash
# Runs ON a Mac whose application firewall is enabled. Homebrew's node is ad-hoc signed, so the
# firewall drops its incoming connections. The official Node.js build is Developer ID signed and is
# allowed by the firewall's own "allow downloaded signed software" policy, with no firewall change.
# Installs the official build privately for fardeskd and prints the node path to use.
set -euo pipefail
. "$(cd "$(dirname "$0")" && pwd)/delete-scratch.sh"

NODE_LINE="${FARDESK_NODE_LINE:-latest-v22.x}"
DEST="$HOME/.local/share/fardeskd-node"
# FARDESK_NODE_BASE_URL: the tests point it at a local folder (file://). The checksum and the signature checks below
# run whatever the source.
BASE_URL="${FARDESK_NODE_BASE_URL:-https://nodejs.org/dist/$NODE_LINE}"
ARCH="$(uname -m | sed 's/x86_64/x64/')"

mkdir -p "$DEST"
cd "$DEST"
TARBALL=""
# The downloads (checksum list and tarball) are scratch: they are deleted when the script ends, also when a check
# fails, and only the unpacked Node stays. Names the script may delete, also the
# leftovers earlier versions moved into the folder's trash folder (deploy/delete-scratch.sh):
SUMS_NAME="SHASUMS256.txt"
TARBALL_PATTERN="node-v*.tar.gz"
TRASH_DIR="$DEST/trash"


delete_downloads() {
  local entry
  delete_scratch "$DEST" "$DEST/$SUMS_NAME" "$SUMS_NAME"
  [ -z "$TARBALL" ] || delete_scratch "$DEST" "$DEST/$TARBALL" "$TARBALL_PATTERN"
  shopt -s nullglob
  local old=("$TRASH_DIR/$SUMS_NAME-"* "$TRASH_DIR"/$TARBALL_PATTERN-*)
  shopt -u nullglob
  for entry in ${old[@]+"${old[@]}"}; do
    case "$(basename "$entry")" in
      "$SUMS_NAME"-*) delete_scratch "$DEST" "$entry" "$SUMS_NAME-*" ;;
      *) delete_scratch "$DEST" "$entry" "$TARBALL_PATTERN-*" ;;
    esac
  done
}
trap delete_downloads EXIT
curl -fsS -o "$SUMS_NAME" "$BASE_URL/$SUMS_NAME"
TARBALL="$(grep -o "node-v[0-9.]*-darwin-$ARCH.tar.gz" SHASUMS256.txt | head -1)"
[ -n "$TARBALL" ] || { echo "no darwin-$ARCH build listed" >&2; exit 1; }
curl -fsS -o "$TARBALL" "$BASE_URL/$TARBALL"
grep " $TARBALL\$" SHASUMS256.txt | shasum -a 256 -c -
tar -xzf "$TARBALL"
NODE_BIN="$DEST/${TARBALL%.tar.gz}/bin/node"
codesign --verify --strict "$NODE_BIN"
codesign -dv "$NODE_BIN" 2>&1 | grep -E "Authority=Developer ID|TeamIdentifier"
"$NODE_BIN" --version
echo "FARDESK_NODE=$NODE_BIN"
