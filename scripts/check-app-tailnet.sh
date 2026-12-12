#!/usr/bin/env bash
# A built app carries no tailnet address (100.64.0.0/10): runs `strings` over a binary, or over every file of an
# .app folder (executable, Info.plist, widget extension, frameworks, resources).
#   check-app-tailnet.sh [--strings-out <file>] <Fardesk.app | executable>
# Prints the finding without the value. Exit 1 on a hit, 0 when clean. --strings-out keeps the strings for further
# checks (the private build gate matches them against the owner denylist).
# Limit: `strings` cannot see Swift small-string literals (15 bytes or less, such as "100.64.0.1"): arm64 keeps
# them as immediates inside instructions. A clean run proves that no LONG string is in the build, not that no short
# address is; the source-level gates over the tree stay the main guard.
set -euo pipefail
umask 077
# shellcheck source=lib/fardesk-env.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib/fardesk-env.sh"

# Exit 2, not 1: 1 means "a tailnet address was found", 2 that the check itself could not run.
die() { fardesk_die '[check-app-tailnet] ERROR: ' "$*" 2; }

OUT=
if [ "${1:-}" = "--strings-out" ]; then
  [ -n "${2:-}" ] || die "--strings-out needs a file"
  OUT=$2; shift 2
fi
TARGET=${1:-}
[ -n "$TARGET" ] || die "usage: check-app-tailnet.sh [--strings-out <file>] <Fardesk.app | executable>"
[ -e "$TARGET" ] || die "no such binary: $TARGET"

if [ -z "$OUT" ]; then
  WORK=$(mktemp -d "${TMPDIR:-/tmp}/fardesk-tailnet.XXXXXX")
  # The strings of the app stay out of the temp folder when the run ends: the folder moves to <repo>/trash.
  trap 'fardesk_trash "$WORK"' EXIT
  OUT="$WORK/strings.txt"
fi
if [ -d "$TARGET" ]; then
  [ -n "$(find "$TARGET" -type f -print -quit)" ] || die "no files in $TARGET"
  find "$TARGET" -type f -print0 | xargs -0 strings -a > "$OUT"
else
  strings -a "$TARGET" > "$OUT"
fi
[ -s "$OUT" ] || die "strings found nothing in $TARGET"

# 100.64.0.0/10 is 100.64.0.0 to 100.127.255.255. The range itself, written exactly as "100.64.0.0/10", is in every
# app on purpose (the ATS exception that lets the app talk to tailnet addresses only): it names no machine, so that one
# literal is removed before the scan; any concrete tailnet address still fails.
TAILNET='(^|[^0-9.])100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.[0-9]{1,3}\.[0-9]{1,3}($|[^0-9])'
# The strings are bytes, not text: in a UTF-8 locale sed stops at the first byte that is no valid UTF-8 ("illegal byte
# sequence") and the rest of the build would pass unread. So the scan runs in the C locale, and a scan that fails is
# an error, never "clean" (grep's exit 1 only says "no match").
scan() { LC_ALL=C sed 's#100\.64\.0\.0/10##g' "$OUT" | { LC_ALL=C grep -a -n -E "$TAILNET" || [ $? -eq 1 ]; } | cut -d: -f1 | tr '\n' ' '; }
lines=$(scan) || die "the scan of the strings failed: nothing is proven about $TARGET"
if [ -n "$lines" ]; then
  echo "HIT tailnet address, strings lines: $lines"
  exit 1
fi
echo "clean: no tailnet address in the strings of $(basename "$TARGET")"
