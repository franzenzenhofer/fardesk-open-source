#!/usr/bin/env bash
# Runs a command and writes its exit code into a result file as the very last act (deploy/detach.sh waits for it).
# Usage: bash with-result.sh <result file> <command> [args...]
RESULT="${1:?usage: with-result.sh <result file> <command> [args...]}"
shift
"$@"
code=$?
echo "$code" > "$RESULT"
exit "$code"
