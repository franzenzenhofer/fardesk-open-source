#!/usr/bin/env bash
# Sourced by the release, deploy and setup scripts. One config file, fardesk.env at the repo root (git ignores it,
# fardesk.env.example is the template); a path in FARDESK_ENV_FILE wins. Variables already set in the environment
# win over the file, so a single run can override one value.
#
#   . "$ROOT/scripts/lib/fardesk-env.sh"
#   fardesk_load_env
#   fardesk_require ASC_APP_ID ASC_KEY_ID || exit 1

FARDESK_REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# The program folder of the daemon, relative to the home folder: a remote machine's shell spells it ~/<this>.
FARDESK_INSTALL_REL=".local/share/fardeskd"

# fardesk_die PREFIX MESSAGE [CODE]: prints PREFIX and MESSAGE on stderr and ends the script with CODE (default 1).
# Each script keeps its own prefix, the words its readers and tests know.
fardesk_die() {
  printf '%s%s\n' "$1" "$2" >&2
  exit "${3:-1}"
}

# fardesk_install_dir: the program folder of the daemon on this computer. FARDESK_INSTALL_DIR names another one
# (`fardeskd update` sets it to its own folder), and then every script reads and installs there, never a second place.
fardesk_install_dir() {
  printf '%s\n' "${FARDESK_INSTALL_DIR:-$HOME/$FARDESK_INSTALL_REL}"
}

fardesk_env_file() {
  printf '%s\n' "${FARDESK_ENV_FILE:-$FARDESK_REPO_ROOT/fardesk.env}"
}

fardesk_load_env() {
  local file key
  local saved=()
  file="$(fardesk_env_file)"
  [[ -f "$file" ]] || return 0
  for key in $(grep -oE '^[A-Z][A-Z0-9_]*=' "$file" | tr -d '='); do
    if [[ -n "${!key+x}" ]]; then saved+=("$key=${!key}"); fi
  done
  set -a
  # shellcheck disable=SC1090
  . "$file"
  set +a
  local pair
  for pair in ${saved[@]+"${saved[@]}"}; do
    export "${pair%%=*}=${pair#*=}"
  done
}

# fardesk_require NAME...: prints one line naming every missing variable and returns 1.
fardesk_require() {
  local name missing=()
  for name in "$@"; do
    if [[ -z "${!name:-}" ]]; then missing+=("$name"); fi
  done
  if [[ ${#missing[@]} -gt 0 ]]; then
    printf 'missing: %s. Set them in the environment or in %s (template: fardesk.env.example).\n' \
      "${missing[*]}" "$(fardesk_env_file)" >&2
    return 1
  fi
}

# fardesk_min_node: the oldest Node the daemon runs on (x.y), read from engines.node of the daemon's package.json.
# The one place that knows it: the doctors and the gate all ask here.
fardesk_min_node() {
  local manifest="$FARDESK_REPO_ROOT/daemon/fardeskd/package.json" version
  version="$(sed -n 's/.*"node": *">=\([0-9][0-9.]*\)".*/\1/p' "$manifest" 2> /dev/null | head -n 1)"
  [[ -n "$version" ]] || { printf 'no engines.node (">=x.y") in %s\n' "$manifest" >&2; return 1; }
  printf '%s\n' "$version"
}

# fardesk_version_at_least HAVE WANT: true when HAVE is WANT or newer (version order, so 22.12 is older than 22.13).
fardesk_version_at_least() {
  [[ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n 1)" == "$2" ]]
}

# fardesk_valid_port VALUE: true for a TCP port number (1 to 65535).
fardesk_valid_port() {
  [[ "$1" =~ ^[0-9]+$ ]] && [[ "$1" -ge 1 && "$1" -le 65535 ]]
}

# fardesk_trash PATH...: moves each path into <repo>/trash (git ignores it) under a time-stamped name. Nothing is deleted.
fardesk_trash() {
  local dir="$FARDESK_REPO_ROOT/trash" item
  mkdir -p "$dir" || return 1
  for item in "$@"; do
    [[ -e "$item" ]] || continue
    mv "$item" "$dir/$(basename "$item")-$(date +%Y%m%d-%H%M%S)-$$" || return 1
  done
}

# fardesk_label: the launchd label of the daemon, <bundle prefix>.fardeskd.
fardesk_label() {
  printf '%s.fardeskd\n' "${FARDESK_BUNDLE_PREFIX:?FARDESK_BUNDLE_PREFIX is not set}"
}

# fardesk_machines: one "name|ssh target|host" line per machine of FARDESK_MACHINES ("Name|target|host;Name|target").
# The ssh target "local" is this computer; the optional host is the tailnet name or IP in URLs (default: the target).
fardesk_machines() {
  printf '%s\n' "${FARDESK_MACHINES:?FARDESK_MACHINES is not set}" | tr ';' '\n' | grep -v '^[[:space:]]*$'
}

# fardesk_stand_ins: one name per line of FARDESK_STAND_INS ("Name;Name"), the computers that go on for the hub, best first.
fardesk_stand_ins() {
  printf '%s\n' "${FARDESK_STAND_INS:-}" | tr ';' '\n' | sed '/^[[:space:]]*$/d'
}

# fardesk_is_stand_in NAME: true when FARDESK_STAND_INS names this computer.
fardesk_is_stand_in() {
  [[ $'\n'"$(fardesk_stand_ins)"$'\n' == *$'\n'"$1"$'\n'* ]]
}

# fardesk_machine_target NAME: the ssh target of a machine; fails when the name is unknown.
fardesk_machine_target() {
  local line name target
  while IFS= read -r line; do
    IFS='|' read -r name target _ <<< "$line"
    if [[ "$name" == "$1" ]]; then
      printf '%s\n' "$target"
      return 0
    fi
  done < <(fardesk_machines)
  printf 'no machine named "%s" in FARDESK_MACHINES\n' "$1" >&2
  return 1
}

# fardesk_tailnet_address HOST: the tailnet IPv4 address (100.64.0.0/10) of a machine, for a peer URL. A literal
# tailnet address passes; a name is resolved with `tailscale ip -4`; anything else is refused with a plain message
# (the daemon accepts only tailnet addresses as peers: Tailscale only).
fardesk_tailnet_address() {
  local host="$1" address o1 o2 rest
  if [[ "$host" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    address="$host"
  else
    address="$(tailscale ip -4 "$host" 2>/dev/null | head -n 1)"
    if [[ -z "$address" ]]; then
      printf '%s is not a tailnet address and `tailscale ip -4 %s` found no machine of that name: use its 100.64.x.x address as the host in FARDESK_MACHINES\n' "$host" "$host" >&2
      return 1
    fi
  fi
  IFS=. read -r o1 o2 rest <<< "$address"
  if [[ "$address" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ && "$o1" -eq 100 && "$o2" -ge 64 && "$o2" -le 127 ]]; then
    printf '%s\n' "$address"
    return 0
  fi
  printf '%s is not in the tailnet range 100.64.0.0/10: Tailscale only, no other way\n' "$address" >&2
  return 1
}
