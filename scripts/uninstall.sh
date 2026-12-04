#!/usr/bin/env bash
# Removes Fardesk from THIS computer, from a clone of the repository: `fardeskd uninstall` with the same options.
#
#   bash scripts/uninstall.sh [--dry-run] [--yes] [--purge]
#
# It runs the installed program. When that is gone already (a second run, or a computer where parts were removed by
# hand), this checkout's daemon is built into a temporary folder and runs the same uninstall, so the rest still ends
# clean. Safe to run again at any time. What it removes and what it keeps: public/AGENT-INSTALL.md, "Remove Fardesk".
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DAEMON="$ROOT/daemon/fardeskd"
INSTALLED="$HOME/.local/share/fardeskd/dist/main.js"

if [ -f "$INSTALLED" ]; then exec node "$INSTALLED" uninstall "$@"; fi
echo "the installed Fardesk program is gone: this checkout's daemon runs the uninstall"
if [ ! -d "$DAEMON/node_modules" ]; then (cd "$DAEMON" && npm ci --no-audit --no-fund); fi
# The build goes to a temporary folder of the system, next to a link to the checkout's dependencies: nothing is added
# to the checkout or to the home folder.
BUILD="$(mktemp -d "${TMPDIR:-/tmp}/fardesk-uninstall-XXXXXX")"
node "$DAEMON/node_modules/typescript/bin/tsc" -p "$DAEMON/tsconfig.build.json" --outDir "$BUILD/dist"
cp "$DAEMON/package.json" "$BUILD/"
ln -s "$DAEMON/node_modules" "$BUILD/node_modules"
exec node "$BUILD/dist/main.js" uninstall "$@"
