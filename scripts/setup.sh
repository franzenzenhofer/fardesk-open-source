#!/usr/bin/env bash
# Guided setup of Fardesk on THIS computer, from a checkout of the public repository. One command, no package registry:
# the GitHub repository is the only source. Safe to run again at any time.
#
#   bash scripts/setup.sh [--check] [--yes] [--name <machine name>] [--approve-hooks] [--add-homes] [--no-pair]
#
# Steps: doctor (Node, Claude Code, Tailscale, optional Ghostty/tmux), init with the defaults (bypass off, generic
# push text, Tailscale-only bind, the Coordinator on with full tools), build and service
# install (launchd on macOS through deploy/detach.sh + deploy/swap-launchd.sh, a systemd user unit on Linux), the Claude homes found on this computer,
# the Claude Code hooks (the diff is shown, then you answer yes or no), the Fardesk skill, and `fardeskd pair --show`.
#   --check          change nothing, report what is done and what is missing (exit 1 when anything is missing)
#   --yes            no questions: installs the hooks and adds the Claude homes it finds (both diffs are still printed),
#                    so an agent can run the whole install; the only step left for a person is scanning the QR code
#   --approve-hooks / --add-homes   answer yes to one of the two questions without asking
#   --update         used by scripts/update.sh: doctor, rebuild, reinstall the service, report the hooks
#   --package <dir>  used by scripts/update.sh: install dir/release.tgz (with dir/release-signature.json) instead of
#                    fetching the package of this checkout's version
#   --no-pair        stop before the pairing QR code
# Signed packages (public/docs/RELEASE-SIGNING.md, "Install from the repository"): while this computer trusts a publisher
# key (the installed daemon's, else this checkout's), the daemon is not built from the checkout: the publisher's signed
# package of the checkout's VERSION comes from the release source (FARDESK_RELEASE_SOURCE), the daemon checks it, and only a
# package that verifies is installed. Without a trusted key the checkout is built as before, and one line says so.
# The many-machine owner flow (fardesk.env, hub, app build) stays in scripts/setup/*.sh; the doctor, hooks and homes
# steps are the same code (scripts/lib/setup-common.sh).
set -uo pipefail
. "$(dirname "$0")/lib/setup-common.sh"
# shellcheck source=lib/signed-release.sh
. "$(dirname "$0")/lib/signed-release.sh"
setup_init "$@"
# shellcheck source=../deploy/delete-scratch.sh
. "$REPO_ROOT/deploy/delete-scratch.sh"
# Release folders of earlier runs stay in trash/ for two days (--check changes nothing).
[[ "$CHECK_ONLY" -eq 1 ]] || sweep_checkout_trash "$REPO_ROOT"

NAME=""
NO_PAIR=0
UPDATE=0
PACKAGE=""
NEXT_IS_PACKAGE=0
for arg in ${ARGS[@]+"${ARGS[@]}"}; do
  if [[ "$NEXT_IS_PACKAGE" -eq 1 ]]; then PACKAGE="$arg"; NEXT_IS_PACKAGE=0; continue; fi
  case "$arg" in
    --yes) APPROVE_HOOKS=1; ADD_HOMES=1 ;;
    --approve-hooks) APPROVE_HOOKS=1 ;;
    --add-homes) ADD_HOMES=1 ;;
    --no-pair) NO_PAIR=1 ;;
    --update) UPDATE=1 ;;
    --package) NEXT_IS_PACKAGE=1 ;;
    --name) ;;
    --*) die "unknown option $arg (see the top of scripts/setup.sh)" ;;
    *) [[ -z "$NAME" ]] && NAME="$arg" ;;
  esac
done
[[ "$NEXT_IS_PACKAGE" -eq 0 ]] || die "--package needs the folder that holds release.tgz"

INSTALL_DIR="$(fardesk_install_dir)"
MAIN="$INSTALL_DIR/dist/main.js"
CONFIG="$(fardesk_config_path)"
export FARDESK_BUNDLE_PREFIX="${FARDESK_BUNDLE_PREFIX:-com.fardesk}"
FARDESK_LABEL="$(fardesk_label)"
export FARDESK_LABEL

fd() { node "$MAIN" "$@"; }
DAEMON_RUN=(fd)
installed() { [[ -f "$MAIN" ]]; }
configured() { [[ -f "$CONFIG" ]]; }

doctor() {
  say "== Doctor"
  doctor_node
  command -v git > /dev/null 2>&1 && ok "git found" || problem "git is missing (updates come from the repository): on a Mac run \`xcode-select --install\`, on Linux install the git package"
  command -v npm > /dev/null 2>&1 && ok "npm found (it only builds this checkout from its locked dependencies)" || problem "npm is missing (it ships with Node from https://nodejs.org)"
  doctor_claude_and_tailscale
  doctor_ghostty
  doctor_tmux
  case "$(uname -s)" in Darwin | Linux) ;; *) problem "$(uname -s) is not supported: macOS and Linux only" ;; esac
}

machine_name() {
  [[ -n "$NAME" ]] && { printf '%s\n' "$NAME"; return; }
  configured && node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).name' "$CONFIG" 2> /dev/null && return
  hostname -s
}

# init and service are one step: install-local.sh writes the safe-default config on the first install.
service() {
  say "== Daemon and service"
  local name status
  name="$(machine_name)"
  if installed && configured && status="$(fd status 2> /dev/null)" && fardesk_status_answers "$status"; then
    [[ "$UPDATE" -eq 1 ]] || { ok "the daemon answers (machine name $name)"; return; }
  fi
  if [[ "$CHECK_ONLY" -eq 1 ]]; then would "the daemon is not installed or does not answer on this computer"; return; fi
  # The signature is checked first, by plain node and without the checkout's dependencies: registry code runs only after.
  signed_package
  if [[ -n "$RELEASE_DIR" ]]; then
    FARDESK_RELEASE_PACKAGE_DIR="$RELEASE_DIR" FARDESK_SKIP_HOOKS=1 bash "$REPO_ROOT/deploy/deploy.sh" local "$name" || die "the install failed"
  else
    # Only the build from the checkout (no trusted key) needs its locked dependencies, dev ones included.
    (cd "$REPO_ROOT/daemon/fardeskd" && npm ci --no-audit --no-fund) || die "installing the locked dependencies failed"
    FARDESK_SKIP_HOOKS=1 bash "$REPO_ROOT/deploy/deploy.sh" local "$name" || die "the install failed"
  fi
  mkdir -p "$INSTALL_DIR"
  printf '%s\n' "$REPO_ROOT" > "$INSTALL_DIR/checkout"
  chmod 600 "$INSTALL_DIR/checkout"
  changed "daemon installed as \"$name\" from $REPO_ROOT (defaults: Tailscale-only bind, no bypass, generic push text, the Coordinator on with full tools: coordinator.fullTools and coordinator.mayApprove in the config narrow it)"
}

# Sets RELEASE_DIR to the folder of the package to install: a signed package that verified while a publisher key is
# trusted, the --package folder unchecked while none is, else nothing (the checkout is built, as before). Every refusal
# stops the run before anything is installed.
RELEASE_DIR=""
signed_package() {
  local trust=0 version dir reason source
  release_trust "$INSTALL_DIR" "$REPO_ROOT" || trust=$?
  case "$trust" in
    0) ;;
    3)
      if [[ -n "$PACKAGE" ]]; then
        say "not verified: $RELEASE_LINE; the package in $PACKAGE is installed without a signature check"
        RELEASE_DIR="$PACKAGE"
      else
        say "not verified: $RELEASE_LINE; the daemon is built from this checkout and installed without a signature check, as before"
      fi
      return
      ;;
    *) die "the publisher keys this computer trusts could not be read, nothing was installed: $RELEASE_LINE" ;;
  esac
  version="$(tr -d '[:space:]' < "$REPO_ROOT/VERSION")"
  if [[ -n "$PACKAGE" ]]; then
    dir="$PACKAGE"
  else
    mkdir -p "$REPO_ROOT/trash" && dir="$(mktemp -d "$REPO_ROOT/trash/release-XXXXXX")" || die "no folder for the release package in $REPO_ROOT/trash"
    source="$(release_source "$REPO_ROOT" 2>&1)" ||
      die "the signed package of version $version has no source, nothing was installed: $source"
    reason="$(release_fetch "$source" "$version" "$dir" 2>&1)" ||
      die "the signed package of version $version could not be fetched, nothing was installed: $reason"
  fi
  # This checkout's version is the owner's own choice, so it may be older than an installed daemon.
  release_verify "$dir" "$version" --allow-older || die "the package of version $version was not installed: $RELEASE_LINE"
  ok "$RELEASE_LINE (the publisher's package; the checkout is not built)"
  RELEASE_DIR="$dir"
}

homes() {
  say "== Claude homes"
  installed || { say "skipped  the daemon is not installed yet"; return; }
  setup_homes_step
}

hooks() {
  say "== Claude Code hooks"
  installed || { say "skipped  the daemon is not installed yet"; return; }
  setup_hooks_step
}

skill() {
  say "== Fardesk skill for your coding agents"
  installed || { say "skipped  the daemon is not installed yet"; return; }
  setup_skill_step
}

# Where the pairing QR code can be shown: "screen" (a picture on this computer's screen), "terminal" (printed into the
# terminal the person runs this in: a computer without a screen, or an SSH session) or "none".
pair_place() {
  if [[ -z "${SSH_CONNECTION:-}" ]]; then
    [[ "$(uname -s)" == "Darwin" ]] && { echo screen; return; }
    [[ -n "${DISPLAY:-}" || -n "${WAYLAND_DISPLAY:-}" ]] && { echo screen; return; }
  fi
  [[ -t 1 ]] && { echo terminal; return; }
  echo none
}

PAIRED=0
pair() {
  [[ "$CHECK_ONLY" -eq 1 || "$NO_PAIR" -eq 1 || "$UPDATE" -eq 1 || "$FAILED" -ne 0 ]] && return
  say "== Pairing"
  case "$(pair_place)" in
    screen)
      say "The QR code opens as a picture on this screen. Scan it in the Fardesk app (first start, or Settings, Machines, Add machine). It is open 2 minutes."
      fd pair --show && PAIRED=1 || problem "pairing did not finish: run \`fardeskd pair --show\` for a new code"
      ;;
    terminal)
      say "This computer has no screen to show a picture on, so the QR code is printed here. Scan it in the Fardesk app (first start, or Settings, Machines, Add machine). It is open 2 minutes."
      fd pair && PAIRED=1 || problem "pairing did not finish: run \`fardeskd pair\` in a terminal on this computer for a new code"
      ;;
    # Run by an agent on a computer without a screen: the install itself is done. The code is never handed to an agent
    # to show (it would pass through its output); the person pairs in a terminal of their own, see "== Next".
    *) say "No screen and no terminal here (an agent runs this): the QR code is left for you, see Next." ;;
  esac
}

# The few things a person still has to do, as one short block at the very end where nobody misses them.
next_steps() {
  [[ "$CHECK_ONLY" -eq 1 || "$UPDATE" -eq 1 ]] && return
  installed || return 0
  say ""
  say "== Next"
  case ":$PATH:" in
    *":$HOME/.local/bin:"*) ;;
    *)
      say "- The command fardeskd is in ~/.local/bin, which is not on your PATH. Add it, then open a new terminal:"
      if [[ "${SHELL:-}" == */zsh ]]; then say "    echo 'export PATH=\"\$HOME/.local/bin:\$PATH\"' >> ~/.zshrc"; else say "    echo 'export PATH=\"\$HOME/.local/bin:\$PATH\"' >> ~/.bashrc"; fi
      ;;
  esac
  if [[ "$HOOKS_DECLINED" -eq 1 ]]; then
    say "- The hooks were not installed, so the pairing QR code was not shown. Run this again with: bash scripts/setup.sh --yes"
  elif [[ "$PAIRED" -eq 0 && "$NO_PAIR" -eq 0 && "$FAILED" -eq 0 && "$(pair_place)" == "none" ]]; then
    say "- Pair the app: open a terminal on this computer (an SSH session works) and run: fardeskd pair"
  elif [[ "$PAIRED" -eq 0 && "$NO_PAIR" -eq 0 && "$FAILED" -ne 0 ]]; then
    say "- Pair the app when the problems above are fixed: fardeskd pair --show (or fardeskd pair in a terminal on a computer without a screen)"
  elif [[ "$PAIRED" -eq 0 ]]; then
    say "- Pair the app: fardeskd pair --show (or fardeskd pair in a terminal on a computer without a screen)"
  fi
  say "- In the app: allow notifications, then turn on Settings, Notifications, the Fardesk relay."
  say "- Another computer: run this setup there, then in the app Settings, Machines, Add machine."
  say "- Later: fardeskd update (newest release), fardeskd status (health), fardeskd uninstall (remove)."
}

doctor
[[ "$FAILED" -eq 0 || "$CHECK_ONLY" -eq 1 ]] || { say "Fix the problems above, then run this script again."; setup_finish; }
service
homes
hooks
skill
pair
next_steps
setup_finish
