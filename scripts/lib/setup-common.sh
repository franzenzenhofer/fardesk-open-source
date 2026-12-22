#!/usr/bin/env bash
# Sourced by scripts/setup.sh and scripts/setup/*.sh. Every setup script is idempotent, prints what it changed and understands --check
# (verify only, change nothing, exit 1 when something is not as configured).
#
#   . "$(dirname "$0")/../lib/setup-common.sh"
#   setup_init "$@"          # sets CHECK_ONLY (0|1) and ARGS (the arguments without --check)
#   ...
#   setup_finish
#
# The steps that scripts/setup.sh (this computer) and scripts/setup/10-daemon.sh (one machine of fardesk.env) share live
# here once: doctor_* (Node, Claude Code, Tailscale, optional tools), setup_hooks_step, setup_homes_step and setup_skill_step. They run the
# installed daemon through DAEMON_RUN (command words) and prefix their messages with SCOPE.

# shellcheck source=fardesk-env.sh
. "$(dirname "${BASH_SOURCE[0]}")/fardesk-env.sh"
# shellcheck source=../../deploy/fardesk-config.sh
. "$FARDESK_REPO_ROOT/deploy/fardesk-config.sh"

export REPO_ROOT="$FARDESK_REPO_ROOT"
# The remote shell expands the tilde.
# shellcheck disable=SC2088
REMOTE_MAIN="~/$FARDESK_INSTALL_REL/dist/main.js"
# The daemon config on a machine, as that machine's shell spells it: its own FARDESK_CONFIG, else the default path.
MACHINE_CONFIG="\"\${FARDESK_CONFIG:-\$HOME/$FARDESK_CONFIG_REL}\""
CHECK_ONLY=0
ARGS=()
FAILED=0
PROBLEMS=0
APPROVE_HOOKS=0
ADD_HOMES=0
HOOKS_DECLINED=0
DAEMON_RUN=()
SCOPE=""

setup_init() {
  local arg
  for arg in "$@"; do
    if [[ "$arg" == "--check" ]]; then CHECK_ONLY=1; else ARGS+=("$arg"); fi
  done
  fardesk_load_env
  # The helper scripts on a machine (deploy/restart-service.sh) restart the agent of this label; macOS needs it.
  if [[ -n "${FARDESK_BUNDLE_PREFIX:-}" ]]; then FARDESK_LABEL="$(fardesk_label)"; export FARDESK_LABEL; fi
}

say() { printf '%s\n' "$*"; }
ok() { printf 'ok       %s\n' "$*"; }
changed() { printf 'changed  %s\n' "$*"; }
would() { printf 'needs    %s\n' "$*"; FAILED=1; }
problem() { printf 'PROBLEM  %s\n' "$*" >&2; FAILED=1; PROBLEMS=1; }
die() { fardesk_die 'ERROR    ' "$*"; }

# Use the same defaults and choices when checking or installing a machine.
setup_check_choice() {
  local report="$1" name="$2" value="${!2:-$3}" allowed choices
  shift 3
  for allowed in "$@"; do
    if [[ "$value" == "$allowed" ]]; then
      if [[ "$report" == problem ]]; then ok "$name=${value:-default}"; fi
      return 0
    fi
  done
  choices="$*"
  if [[ -z "$1" ]]; then choices="(empty)$choices"; fi
  "$report" "$name must be one of: $choices; got \"$value\""
}

setup_check_choices() {
  setup_check_choice "$1" FARDESK_ALLOW_BYPASS false true false
  setup_check_choice "$1" FARDESK_COORDINATOR "" "" true false
  setup_check_choice "$1" FARDESK_COORDINATOR_FULL_TOOLS true true false
  setup_check_choice "$1" FARDESK_PUSH_CONTENT generic generic full
}

setup_finish() {
  # A check that found only "needs" lines (work the setup does, such as a first install) is not a failure for the
  # person reading it; the exit code stays 1 so scripts still see that something is left to do.
  if [[ "$FAILED" -ne 0 ]]; then
    if [[ "$CHECK_ONLY" -eq 0 ]]; then say "finished with problems"
    elif [[ "$PROBLEMS" -eq 0 ]]; then say "check done: nothing is in the way, run the same command without --check to do the steps marked needs"
    else say "check failed: fix the PROBLEM lines above first"; fi
    exit 1
  fi
  say "all good"
}

# machine_target NAME: the ssh target of a machine of FARDESK_MACHINES; prints the problem and fails when the name is
# unknown. Called as TARGET="$(machine_target NAME)" || exit 1: an exit inside $(...) ends only the subshell.
machine_target() { fardesk_machine_target "$1"; }

# on_machine TARGET COMMAND: runs a shell command there ("local" = here, else over ssh in a login shell).
on_machine() {
  if [[ "$1" == "local" ]]; then
    bash -lc "$2"
  else
    printf '%s\n' "$2" | ssh -o BatchMode=yes -o ConnectTimeout=10 "$1" 'bash -l -s'
  fi
}

# fardeskd TARGET ARGS...: runs the installed daemon binary on a machine (the arguments are quoted, a path with a space survives).
fardeskd() {
  local target="$1"
  shift
  on_machine "$target" "node $REMOTE_MAIN $(fardesk_quote "$@")"
}

# daemon_config_value TARGET JQ_FILTER: one value of the machine's config.json ("null" when the key is absent).
daemon_config_value() {
  on_machine "$1" "jq -r '$2' $MACHINE_CONFIG"
}

# confirm FLAG QUESTION: yes when the flag is 1, else asks on the terminal; without a terminal the answer is no.
confirm() {
  [[ "$1" -eq 1 ]] && return 0
  [[ -t 0 ]] || return 1
  local answer
  read -r -p "$2 [y/N] " answer
  [[ "$answer" == "y" || "$answer" == "Y" || "$answer" == "yes" ]]
}

# --- doctor: what this computer needs, shared by scripts/setup.sh and scripts/setup/00-doctor.sh ---

# The oldest Node comes from engines.node of the daemon's package.json (fardesk_min_node), nowhere else.
doctor_node() {
  local minimum have
  minimum="$(fardesk_min_node)" || { problem "the Node minimum of the daemon could not be read"; return; }
  command -v node > /dev/null 2>&1 || { problem "node $minimum or newer is needed (the daemon runs on it): https://nodejs.org"; return; }
  have="$(node -p 'process.versions.node')"
  if fardesk_version_at_least "$have" "$minimum"; then ok "node v$have"; else problem "node v$have is too old, $minimum or newer is needed (the daemon runs on it): https://nodejs.org"; fi
}

# The command line tool inside the macOS Tailscale app, the same one the daemon falls back to (MAC_APP_CLI in
# daemon/fardeskd/src/config/tailscale.ts): a Mac with only the Tailscale app has no `tailscale` on PATH.
TAILSCALE_MAC_APP_CLI="${FARDESK_TAILSCALE_MAC_APP_CLI:-/Applications/Tailscale.app/Contents/MacOS/Tailscale}"

# 0 when one of the Tailscale commands the daemon uses says Tailscale is up and logged in.
tailscale_is_up() {
  tailscale status > /dev/null 2>&1 && return 0
  [[ "$(uname -s)" == "Darwin" && -x "$TAILSCALE_MAC_APP_CLI" ]] && "$TAILSCALE_MAC_APP_CLI" status > /dev/null 2>&1
}

doctor_claude_and_tailscale() {
  if claude --version > /dev/null 2>&1; then ok "claude $(claude --version 2>&1 | head -1)"; else problem "Claude Code is missing or not working: install it from https://code.claude.com, then run \`claude\` once and log in"; fi
  if tailscale_is_up; then ok "tailscale is up"; else problem "Tailscale is not running or not logged in on this computer: install it from https://tailscale.com/download, sign in, and check that it says Connected"; fi
}

doctor_ghostty() {
  [[ "$(uname -s)" == "Darwin" ]] || return 0
  if [[ -d /Applications/Ghostty.app ]]; then ok "Ghostty found"; else say "skipped  Ghostty not found (optional: needed only to type /clear and /compact into a terminal chat)"; fi
}

doctor_tmux() {
  if command -v tmux > /dev/null 2>&1; then ok "tmux found"; else say "skipped  tmux not found (optional: needed only to stop chats started in a terminal)"; fi
}

# --- hooks, Claude homes and skill of the daemon that DAEMON_RUN reaches ---

setup_hooks_step() {
  local diff
  diff="$("${DAEMON_RUN[@]}" install-hooks --dry-run 2>&1)" || { problem "${SCOPE}install-hooks --dry-run failed: $diff"; return; }
  if ! grep -q "would change" <<< "$diff"; then ok "${SCOPE}the Claude Code hooks are installed"; return; fi
  say "$diff"
  if [[ "$CHECK_ONLY" -eq 1 ]]; then would "${SCOPE}the hooks above are not installed"; return; fi
  if confirm "$APPROVE_HOOKS" "Install exactly this into your Claude settings?"; then
    if "${DAEMON_RUN[@]}" install-hooks > /dev/null; then changed "${SCOPE}Claude Code hooks installed (fardeskd uninstall-hooks removes them)"; else problem "${SCOPE}installing the hooks failed"; fi
  else
    say "The hooks above are not installed: chats are listed but get no live state. Run again with --approve-hooks to install them."
    FAILED=1
    HOOKS_DECLINED=1
  fi
}

# Claude homes the daemon does not read: their sessions are invisible. Adding one edits its settings.json, so it is never silent.
setup_homes_step() {
  local listing found line path added
  listing="$("${DAEMON_RUN[@]}" homes 2>&1)" || { problem "${SCOPE}the Claude homes check failed: $listing"; return; }
  found="$(grep '^found, not configured' <<< "$listing")" || { ok "${SCOPE}every Claude home on this computer is read"; return; }
  say "$found"
  if [[ "$CHECK_ONLY" -eq 1 ]]; then would "${SCOPE}Claude homes found that the daemon does not read (their chats stay invisible)"; return; fi
  confirm "$ADD_HOMES" "Add these homes (their settings.json gets the hooks, with a backup)?" || { say "Sessions in these homes stay invisible. Run again with --add-homes to add them all, or add one: fardeskd homes add <path>."; return; }
  # Each line ends with ": fardeskd homes add <path>", so the path is everything after that marker, spaces included.
  while IFS= read -r line; do
    path="${line#*: fardeskd homes add }"
    if [[ "$path" == "$line" || -z "$path" ]]; then problem "${SCOPE}cannot read a Claude home path from: ${line}"; continue; fi
    if added="$("${DAEMON_RUN[@]}" homes add "$path" 2>&1)"; then changed "${SCOPE}Claude home $path added"; else problem "${SCOPE}Claude home $path could not be added: ${added}"; fi
  done <<< "$found"
}

# The skill that tells the coding agents there what Fardesk is and how to ask it. The daemon's install puts it in place;
# this step says where it is, and adds it where it is missing. A skill of the same name that is not ours stays as it is.
setup_skill_step() {
  local places
  if [[ "$CHECK_ONLY" -eq 1 ]]; then
    places="$("${DAEMON_RUN[@]}" install-skill --dry-run 2>&1)" || { would "${SCOPE}the installed Fardesk brings no skill yet: update it (bash scripts/update.sh)"; return; }
    if grep -q "would be" <<< "$places"; then say "$places"; would "${SCOPE}the Fardesk skill above is not in place"; return; fi
  else
    places="$("${DAEMON_RUN[@]}" install-skill 2>&1)" || { problem "${SCOPE}the Fardesk skill could not be installed: $places"; return; }
  fi
  say "$places"
  ok "${SCOPE}the coding agents know Fardesk (fardeskd uninstall-skill removes the skill)"
}
