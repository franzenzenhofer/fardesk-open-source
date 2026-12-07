// What an update package may hold (F12). It is judged twice: before tar runs, by reading the gzipped tar stream itself
// (kinds of entries, names, count, unpacked size), so a package that breaks a rule never reaches tar and nothing is
// written; and again on the folder tar unpacked, so a package that tar reads differently from this reader still leaves
// nothing but files and folders within the limits behind. The first judgement is the plain Node module packageRules.mjs
// (scripts/setup.sh runs it without `npm ci`); this file is its typed face and holds the second, which needs a folder.
import { chmodSync, lstatSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { counter, inspectPackage, ONLY_FILES, refuse, RELEASE_PACKAGE_LIMITS as LIMITS, NOT_A_PACKAGE as NOT_A_PACKAGE_WORDS } from "./packageRules.mjs";
import type { PackageLimits } from "./packageRules.mjs";
import { asFardeskError, asFardeskErrorAsync } from "./ruleErrors.js";

export type { PackageLimits };

/** A release unpacks to about 5 MB in about 1,000 files and folders: the limits leave room twenty times over. */
export const RELEASE_PACKAGE_LIMITS: PackageLimits = LIMITS;

export const NOT_A_PACKAGE: string = NOT_A_PACKAGE_WORDS;

/** Judges the package before tar runs: gzip, then tar entries of files and folders only, inside the folder, within the limits. */
export async function checkPackage(compressed: Buffer, limits: PackageLimits): Promise<void> {
  await asFardeskErrorAsync(() => inspectPackage(compressed, limits));
}

/** A folder its owner can read, write and enter: the installer copies from it, and the next update removes it. */
const OWNER_ALL = 0o700;

/**
 * Judges what tar unpacked: only files and folders, within the limits, and every folder open to its owner (a package
 * can set the modes of its folders, also of the unpacked folder itself through its "./" entry). `dir` is not counted.
 */
export function checkUnpacked(dir: string, limits: PackageLimits): void {
  const count = counter(limits);
  const walk = (relative: string): void => {
    if ((lstatSync(join(dir, relative)).mode & OWNER_ALL) !== OWNER_ALL) refuse(`the release package holds a folder its owner cannot open (${relative === "" ? "." : relative})`);
    for (const entry of readdirSync(join(dir, relative), { withFileTypes: true })) {
      const path = relative === "" ? entry.name : `${relative}/${entry.name}`;
      const stats = lstatSync(join(dir, path));
      if (stats.isDirectory()) {
        count(0);
        walk(path);
      } else if (stats.isFile()) {
        count(stats.size);
      } else {
        refuse(`the release package holds ${stats.isSymbolicLink() ? "a symbolic link" : "an entry that is no file"} (${path}): ${ONLY_FILES}`);
      }
    }
  };
  asFardeskError(() => { walk(""); });
}

/** Removes an unpacked folder whatever modes its folders got (a closed folder would make the removal fail for good). */
export function removeUnpacked(dir: string): void {
  const open = (path: string): void => {
    const stats = lstatSync(path, { throwIfNoEntry: false });
    if (stats?.isDirectory() !== true) return;
    chmodSync(path, OWNER_ALL);
    for (const name of readdirSync(path)) open(join(path, name));
  };
  open(dir);
  rmSync(dir, { recursive: true, force: true });
}
