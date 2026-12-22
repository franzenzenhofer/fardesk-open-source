// Our own small state files (devices, mutes): strict zod schema on read, private atomic write.
import { randomUUID } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { z } from "zod";
import { PRIVATE_DIR_MODE, PRIVATE_FILE_MODE } from "../config/fileModes.js";
import { FardeskError } from "./errors.js";
import { createLogger, stderrSink } from "./log.js";

const log = createLogger(stderrSink, () => new Date());

export function readJsonState<S extends z.ZodType>(path: string, schema: S, label: string, whenMissing: z.infer<S>): z.infer<S> {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return whenMissing;
    throw error;
  }
  try {
    return schema.parse(JSON.parse(raw));
  } catch (error) {
    throw new FardeskError("internal", `${label} ${path} is corrupt: ${(error as Error).message}`);
  }
}

/**
 * Moves a state file that cannot be used to a new name next to it, one that no write and no later damage takes again,
 * and returns that name. The bytes stay as they were.
 */
export function setJsonStateAside(path: string): string {
  const aside = `${path}.damaged-${randomUUID()}`;
  renameSync(path, aside);
  return aside;
}

/** Writes ("w") and flushes the file to the disk before it is closed, so a rename after it never points at a short file; "r" only flushes (a folder after a rename). */
function writeFlushed(path: string, text: string, flag: "w" | "r"): void {
  const fd = openSync(path, flag, PRIVATE_FILE_MODE);
  try {
    if (flag === "w") writeFileSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * Atomic and durable (DPA-6): the temp file is flushed before the rename and the folder after it, so a power cut right
 * after a write leaves the old or the new file, never a short one. A failed write removes its temp file and throws.
 */
export function writeJsonState(path: string, value: unknown): void {
  const folder = dirname(path);
  mkdirSync(folder, { recursive: true, mode: PRIVATE_DIR_MODE });
  const temp = `${path}.${process.pid}.tmp`;
  try {
    writeFlushed(temp, JSON.stringify(value, null, 2), "w");
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
  flushFolderBestEffort(folder);
}

/**
 * The file already holds the new value here, so a failed flush of the folder must not fail the write: callers would
 * keep their old memory while the file is new. Some file systems refuse to flush a folder; that only weakens the
 * guard against a power cut, so it is logged and ignored on purpose.
 */
function flushFolderBestEffort(folder: string): void {
  try {
    writeFlushed(folder, "", "r");
  } catch (error) {
    log.warn("state folder not flushed (best effort)", { folder, error: error instanceof Error ? error.message : String(error) });
  }
}
