#!/usr/bin/env bash
# Sourced by deploy/install-local.sh and deploy/install-signed-node.sh (#441): the one guarded delete of the install
# scripts. Only definitions at the top level, nothing runs on sourcing.
#
#   . "$(dirname "$0")/delete-scratch.sh"
#   delete_scratch "$INSTALL_DIR" "$INSTALL_DIR/node_modules.staging" "node_modules.staging"

# delete_scratch ROOT PATH PATTERN: deletes PATH for good, but only a direct child of ROOT or of ROOT/trash whose name
# fits PATTERN, that is no symlink and belongs to this user. Anything else is left alone with a warning. npm leaves
# read-only files and folders behind, so write permission comes first.
delete_scratch() {
  local root="$1" path="$2" pattern="$3" parent name
  { [ -e "$path" ] || [ -L "$path" ]; } || return 0
  parent="$(dirname "$path")"
  name="$(basename "$path")"
  if [ "$parent" != "$root" ] && [ "$parent" != "$root/trash" ]; then
    echo "warning: not deleting $path: it is not inside $root or its trash folder" >&2
    return 0
  fi
  # shellcheck disable=SC2254
  case "$name" in $pattern) ;; *) echo "warning: not deleting $path: the name does not fit $pattern" >&2; return 0 ;; esac
  if [ -L "$path" ] || [ -z "$(find "$path" -maxdepth 0 -user "$(id -un)" 2> /dev/null)" ]; then
    echo "warning: not deleting $path: it is a symlink or not owned by $(id -un)" >&2
    return 0
  fi
  chmod -R u+w "$path" || true
  rm -rf -- "$path"
}

# The trash folder of a checkout or an install keeps only what is younger than this (owner rule, #436).
TRASH_MAX_AGE_MINUTES=2880

# sweep_trash_folder ROOT KEEP...: deletes every direct child of ROOT/trash that is older than two days by mtime, except
# the names that fit a KEEP pattern (shell patterns, e.g. "heavy.lock*"). Same guards as delete_scratch: nothing outside
# ROOT/trash, no symlink, nothing another user owns. A missing trash folder is fine.
sweep_trash_folder() {
  local root="$1" trash entry name keep skip
  shift
  trash="$root/trash"
  { [ -d "$trash" ] && [ ! -L "$trash" ]; } || return 0
  while IFS= read -r entry; do
    name="$(basename "$entry")"
    skip=0
    for keep in "$@"; do
      # shellcheck disable=SC2254
      case "$name" in $keep) skip=1 ;; esac
    done
    [ "$skip" -eq 1 ] || delete_scratch "$root" "$entry" "*"
  done < <(find "$trash" -mindepth 1 -maxdepth 1 -mmin "+$TRASH_MAX_AGE_MINUTES" ! -type l -user "$(id -un)" 2> /dev/null)
}
