// The one writer for files that belong to Claude Code (`~/.claude.json`, `settings.json`). Claude Code and the owner
// edit them too, so a write here must never lose their change, must keep a symlink a symlink, and must leave nothing
// behind when it fails. The daemon's own state files use `core/jsonState.ts` instead.
import { chmodSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { PRIVATE_DIR_MODE, PRIVATE_FILE_MODE } from "../../../config/fileModes.js";
import { FardeskError } from "../../../core/errors.js";
import { errorCode } from "../../../core/processes.js";

const MODE_MASK = 0o777;
/** One retry: a second change between read and rename means someone is editing the file in a loop, which is not ours to fight. */
const ATTEMPTS = 2;

/** What a change returns: the new text, or null when the file is right as it is. */
export type ClaudeFileChange = (current: string | null) => string | null;

export type ClaudeFileEdit = {
  path: string;
  change: ClaudeFileChange;
  /** Path of a copy of the bytes that were read (not written for a new file); null: no copy. */
  backupPath: string | null;
};

export type ClaudeFileResult = { written: boolean; backupPath: string | null };

/** The file a path really names: a symlink is followed, so the write replaces the target and the link stays a link. */
function targetOf(path: string): string {
  const stats = lstatSync(path, { throwIfNoEntry: false });
  return stats?.isSymbolicLink() === true ? realpathSync(path) : path;
}

function readBytes(path: string): Buffer | null {
  try {
    return readFileSync(path);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
}

const sameBytes = (a: Buffer | null, b: Buffer | null): boolean => (a === null || b === null ? a === b : a.equals(b));

type Attempt = { done: ClaudeFileResult } | { changedUnderneath: true };

function attempt(target: string, edit: ClaudeFileEdit): Attempt {
  const before = readBytes(target);
  const next = edit.change(before === null ? null : before.toString("utf8"));
  if (next === null) return { done: { written: false, backupPath: null } };
  const mode = before === null ? PRIVATE_FILE_MODE : statSync(target).mode & MODE_MASK;
  mkdirSync(dirname(target), { recursive: true, mode: PRIVATE_DIR_MODE });
  const temp = `${target}.fardesk-tmp-${process.pid}`;
  try {
    writeFileSync(temp, next, { mode });
    chmodSync(temp, mode);
    if (!sameBytes(readBytes(target), before)) return { changedUnderneath: true };
    const backupPath = before === null ? null : edit.backupPath;
    if (before !== null && backupPath !== null) writeFileSync(backupPath, before, { mode });
    renameSync(temp, target);
    return { done: { written: true, backupPath } };
  } finally {
    rmSync(temp, { force: true });
  }
}

/** Reads the file, asks `change` for the new text and replaces the file with it. Throws `conflict` when the file keeps changing underneath. */
export function editClaudeFile(edit: ClaudeFileEdit): ClaudeFileResult {
  const target = targetOf(edit.path);
  for (let tries = 0; tries < ATTEMPTS; tries += 1) {
    const result = attempt(target, edit);
    if ("done" in result) return result.done;
  }
  throw new FardeskError("conflict", `${edit.path} was changed by someone else while it was being updated: nothing was written, try again`);
}
