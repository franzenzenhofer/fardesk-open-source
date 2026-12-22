#!/usr/bin/env bash
# Sourced by deploy/install-local.sh and deploy/install-signed-node.sh (#441) and by scripts/gates.sh, setup.sh and
# update.sh: the one guarded delete of the install and checkout scripts. Only definitions at the top level, nothing runs on sourcing.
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

# sweep_old_entries FOLDER KEEP...: deletes every direct child of FOLDER that is older than two days by mtime, except
# the names that fit a KEEP pattern (shell patterns). Same guards as delete_scratch: nothing outside FOLDER, no symlink,
# nothing another user owns. A missing folder, or one that is a symlink, is left alone.
sweep_old_entries() {
  local folder="$1" entry name keep skip
  shift
  { [ -d "$folder" ] && [ ! -L "$folder" ]; } || return 0
  while IFS= read -r entry; do
    name="$(basename "$entry")"
    skip=0
    for keep in "$@"; do
      # shellcheck disable=SC2254
      case "$name" in $keep) skip=1 ;; esac
    done
    [ "$skip" -eq 1 ] || delete_scratch "$folder" "$entry" "*"
  done < <(find "$folder" -mindepth 1 -maxdepth 1 -mmin "+$TRASH_MAX_AGE_MINUTES" ! -type l -user "$(id -un)" 2> /dev/null)
}

# sweep_trash_folder ROOT KEEP...: sweep_old_entries on ROOT/trash.
sweep_trash_folder() {
  local root="$1"
  shift
  sweep_old_entries "$root/trash" "$@"
}

# The trash folder of a checkout keeps the working folders of the gates and the live lock of the one-heavy-job rule;
# the released locks (heavy.lock.done.*) go like everything else.
sweep_checkout_trash() {
  sweep_trash_folder "$1" gate-stamps gates-last gates-prev ocr-cache heavy.lock heavy.lock.guard
}
