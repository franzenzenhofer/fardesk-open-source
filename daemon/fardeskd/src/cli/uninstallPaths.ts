// The safety check in front of every removal of `fardeskd uninstall`: the path is inside the user's home folder (also
// after resolving the symlinks of its parent folders), it has exactly the expected name, and it is what it should be: a
// real folder or file (a symlink is never followed), or for a service link a symlink to the expected unit file.
import { lstatSync, readFileSync, readlinkSync, realpathSync, rmSync, unlinkSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import { FardeskError } from "../core/errors.js";
import { isInside } from "../core/paths.js";
import { errorCode } from "../core/processes.js";

export type TargetKind = "folder" | "file" | "link";

export type Target = {
  path: string;
  kind: TargetKind;
  /** The name the path must end in, for example `fardeskd` for the program folder. */
  name: string;
  /** For a link: the file it must point to. */
  linksTo?: string;
};

export type TargetState = { state: "present" } | { state: "missing" } | { state: "refused"; why: string };

// Strict on purpose: the home folder itself is never a thing the uninstall may remove.
const inside = (folder: string, path: string): boolean => isInside(path, folder);

/**
 * The text of a file the plan looks into; "" only when there is no such file (also when a folder on its way is a plain
 * file). Any other failure (no permission) throws, so the plan never says "not Fardesk's" about a file it could not read.
 */
export function readTextIfPresent(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return "";
    throw error;
  }
}

function realOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/** For a file that is edited, not removed: true when the file it names (symlinks followed) lies inside the home folder. */
export function realInside(home: string, path: string): boolean {
  const realHome = realOrNull(home);
  const real = realOrNull(path);
  return realHome !== null && real !== null && inside(realHome, real);
}

/** Where the path stands; nothing is changed. */
export function checkTarget(home: string, target: Target): TargetState {
  const { path } = target;
  if (!isAbsolute(path) || resolve(path) !== path) return { state: "refused", why: "not a plain absolute path" };
  if (basename(path) !== target.name) return { state: "refused", why: `its name is not ${target.name}` };
  if (!inside(home, path)) return { state: "refused", why: "not inside the home folder" };
  const realHome = realOrNull(home);
  const realParent = realOrNull(dirname(path));
  if (realHome === null || realParent === null) return { state: "missing" };
  if (realParent !== realHome && !inside(realHome, realParent)) return { state: "refused", why: "a folder on its way is a symbolic link out of the home folder" };
  const stats = lstatSync(path, { throwIfNoEntry: false });
  if (stats === undefined) return { state: "missing" };
  if (target.kind === "link") {
    if (!stats.isSymbolicLink()) return { state: "refused", why: "not a symbolic link" };
    return resolve(dirname(path), readlinkSync(path)) === target.linksTo ? { state: "present" } : { state: "refused", why: "it points somewhere else" };
  }
  if (stats.isSymbolicLink()) return { state: "refused", why: "a symbolic link (not followed)" };
  if (target.kind === "folder" && !stats.isDirectory()) return { state: "refused", why: "not a folder" };
  if (target.kind === "file" && !stats.isFile()) return { state: "refused", why: "not a plain file" };
  return { state: "present" };
}

/** Checks again, then removes: a folder with everything in it (symlinks inside are removed, never followed), a file or a link. */
export function removeTarget(home: string, target: Target): "removed" | "already gone" {
  const state = checkTarget(home, target);
  if (state.state === "missing") return "already gone";
  if (state.state === "refused") throw new FardeskError("invalid_request", `${target.path} was not removed: ${state.why}`);
  if (target.kind === "folder") rmSync(target.path, { recursive: true });
  else unlinkSync(target.path);
  return "removed";
}
