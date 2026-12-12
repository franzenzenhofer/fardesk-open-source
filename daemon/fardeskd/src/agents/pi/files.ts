// The session files of a pi home: `<sessions>/--<working folder>--/<start time>_<session id>.jsonl`, or the same file directly
// in `<sessions>/` (chats started with `--session-dir`, verified with pi 1.5.x on 2026-11-25). The folder name is
// lossy (every `/`, `\` and `:` became `-`), so nothing is read from it: the header of the file names the folder.
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { errorCode } from "../../core/processes.js";
import type { PiHome } from "./config.js";

export type PiFile = { path: string; mtimeMs: number; size: number; home: PiHome };

const SESSION_FILE = /\.jsonl$/;

function namesIn(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch (error) {
    if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return [];
    throw error;
  }
}

function fileAt(path: string, home: PiHome): PiFile[] {
  try {
    const { mtimeMs, size } = statSync(path);
    return [{ path, mtimeMs, size, home }];
  } catch (error) {
    if (errorCode(error) === "ENOENT") return [];
    throw error;
  }
}

/** Called for a folder or file that could not be read: it is skipped on its own, the rest of the home is still listed. */
export type OnSkip = (path: string, error: unknown) => void;

function skipping(path: string, onSkip: OnSkip, read: () => PiFile[]): PiFile[] {
  try {
    return read();
  } catch (error) {
    onSkip(path, error);
    return [];
  }
}

function filesOfFolder(home: PiHome, folder: string, onSkip: OnSkip): PiFile[] {
  const folderPath = join(home.sessionsDir, folder);
  return skipping(folderPath, onSkip, () => namesIn(folderPath).filter((name) => SESSION_FILE.test(name)).flatMap((name) => {
    const path = join(folderPath, name);
    return skipping(path, onSkip, () => fileAt(path, home));
  }));
}

/** A file directly in the sessions folder: pi writes there, without a working-folder subfolder, when it is started with `--session-dir` (as Fardesk starts its chats). */
function filesAtRoot(home: PiHome, name: string, onSkip: OnSkip): PiFile[] {
  const path = join(home.sessionsDir, name);
  return skipping(path, onSkip, () => fileAt(path, home));
}

/**
 * The newest `limit` session files of a home, plus every file `keep` names (the chats Fardesk runs: their pi lives, so
 * they stay listed whatever the history limit says). A home that does not exist lists nothing (pi was never run there); a
 * home whose own folder cannot be read throws, and one unreadable folder or file inside it only goes to `onSkip`.
 */
export function listSessionFiles(home: PiHome, limit: number, onSkip: OnSkip, keep: (path: string) => boolean = () => false): PiFile[] {
  const files = namesIn(home.sessionsDir).flatMap((name) => SESSION_FILE.test(name) ? filesAtRoot(home, name, onSkip) : filesOfFolder(home, name, onSkip));
  return files.toSorted((a, b) => b.mtimeMs - a.mtimeMs).filter((file, index) => index < limit || keep(file.path));
}
