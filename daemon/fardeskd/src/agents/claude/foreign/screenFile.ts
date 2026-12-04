// The screen file Ghostty writes for its `write_screen_file:copy` action (L-1 of the security review of 2026-12-01).
// The screen script (ghosttyScripts.ts) hands over the path that reached the clipboard and its own temporary folder; this
// reads and removes the file only when it is Ghostty's own: a regular file (no link, no folder) named screen.txt inside
// that temporary folder. A path the owner copied in that moment is neither read nor deleted.
import { lstatSync, readFileSync, realpathSync, unlinkSync } from "node:fs";
import { basename, dirname, isAbsolute, sep } from "node:path";
import { FardeskError } from "../../../core/errors.js";

const SCREEN_FILE = "screen.txt";
/** A screen is a few kilobytes; a larger file is not one. */
const MAX_SCREEN_BYTES = 4_000_000;
const NOT_THE_SCREEN = "the clipboard did not hold the screen file of Ghostty";

/** The script's answer: its temporary folder, then the path from the clipboard, one per line. */
function partsOf(answer: string): { folder: string; path: string } | null {
  const lines = answer.replace(/\n$/u, "").split("\n");
  const [folder, path] = lines;
  if (lines.length !== 2 || folder === undefined || path === undefined || !isAbsolute(folder) || !isAbsolute(path)) return null;
  return { folder, path };
}

const realOrNull = (path: string): string | null => {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
};

/** The path when it is Ghostty's screen file, else null. The file itself must not be a link: only its folders are resolved. */
function screenPathOf(answer: string): string | null {
  const parts = partsOf(answer);
  if (parts === null || basename(parts.path) !== SCREEN_FILE) return null;
  const folder = realOrNull(parts.folder);
  const parent = realOrNull(dirname(parts.path));
  if (folder === null || parent === null || !`${parent}${sep}`.startsWith(`${folder}${sep}`)) return null;
  const facts = lstatSync(parts.path, { throwIfNoEntry: false });
  return facts?.isFile() === true && facts.size <= MAX_SCREEN_BYTES ? parts.path : null;
}

/** The screen text; the file is removed after it was read. Anything else throws and touches nothing. */
export function readScreenFile(answer: string): string {
  const path = screenPathOf(answer);
  if (path === null) throw new FardeskError("unsupported", NOT_THE_SCREEN);
  const text = readFileSync(path, "utf8");
  unlinkSync(path);
  return text;
}
