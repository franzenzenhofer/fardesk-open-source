#!/bin/bash
# The first seconds of Claude Code 2.1.355 in a folder nobody trusted yet (startingClaude.ts): draws the captured question,
# moves its pointer with the arrow keys; Enter on "No, exit" ends it, Enter on "Yes" registers the chat and goes on.
# Usage: startingClaude.sh <folder with no.txt, yes.txt and registry.json> <sessions folder of the Claude home>
cd "$1" || exit 1
SESSIONS="$2"
shown=no
draw() { printf '\033[2J\033[H'; cat "$shown.txt"; }
stty -echo
draw
while IFS= read -rsn1 key; do
  if [ "$key" = $'\033' ]; then
    IFS= read -rsn2 _
    if [ "$shown" = no ]; then shown=yes; else shown=no; fi
    draw
  elif [ -z "$key" ]; then
    if [ "$shown" = no ]; then exit 0; fi
    break
  fi
done
printf '\033[2J\033[Hready'
sed "s/PID/$$/" registry.json > "$SESSIONS/$$.json"
sleep 60
