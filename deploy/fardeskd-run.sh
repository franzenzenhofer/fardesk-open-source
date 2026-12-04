#!/bin/bash
# systemd entry point for fardeskd on Linux. The unit starts it with `bash -l`, so the login profile of the user runs
# before this script, and the daemon and the Claude sessions it starts get the same environment as a login shell.
# No secret lives in the unit file. exec keeps the daemon the main process of the unit (KillMode=process).
# Usage (from the unit): bash -l fardeskd-run.sh <node binary> <main.js>
exec "$1" "$2" serve
