// The state of the last self-update, kept in a small JSON file so the next daemon process (after the restart the installer causes) can report it.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { uptime } from "node:os";
import { z } from "zod";
import { updateStateSchema } from "../contract/schema.js";
import { PRIVATE_DIR_MODE } from "../config/fileModes.js";
import { readJsonState, writeJsonState } from "../core/jsonState.js";
import { MS_PER_MINUTE, MS_PER_SECOND } from "../core/time.js";
import type { UpdatePaths } from "./paths.js";

const recordSchema = z.object({ state: updateStateSchema, message: z.string().nullable(), version: z.string().nullable(), at: z.iso.datetime().nullable() });

export type UpdateRecord = z.infer<typeof recordSchema>;

const IDLE: UpdateRecord = { state: "idle", message: null, version: null, at: null };
const MAX_MESSAGE_CHARS = 300;
/** An update whose installer is no longer alive and that has not finished (and not failed) after this long is taken as dead. */
export const DEFAULT_STALE_MS = 15 * MS_PER_MINUTE;

export type UpdateTracker = {
  current(): UpdateRecord;
  /** A new update with this target version starts: clears the old log and exit code. */
  begin(version: string): void;
  fail(message: string): void;
};

export type TrackerOptions = { paths: UpdatePaths; ownVersion: string; now: () => Date; staleMs: number };

function readExitCode(path: string): number | null {
  if (!existsSync(path)) return null;
  const code = Number.parseInt(readFileSync(path, "utf8").trim(), 10);
  return Number.isNaN(code) ? null : code;
}

function lastLogLine(path: string): string | null {
  if (!existsSync(path)) return null;
  const lines = readFileSync(path, "utf8").split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const last = lines.at(-1);
  return last === undefined ? null : last.slice(0, MAX_MESSAGE_CHARS);
}

type Writer = { save(state: UpdateRecord["state"], message: string | null, version: string | null): UpdateRecord };

/** The installer wrapper's process id, null before it wrote one. */
function readPid(path: string): number | null {
  if (!existsSync(path)) return null;
  const pid = Number.parseInt(readFileSync(path, "utf8").trim(), 10);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

/** Signal 0 only asks whether the process exists; EPERM means it exists but belongs to someone else. */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** A process id recorded before this computer last started belongs to a process that is gone, whatever has that number now (DHP-12). Real clocks on purpose: the file time is a real time. */
function recordedSinceBoot(path: string): boolean {
  return statSync(path).mtimeMs >= Date.now() - uptime() * MS_PER_SECOND;
}

function installerRuns(path: string): boolean {
  const pid = readPid(path);
  return pid !== null && recordedSinceBoot(path) && isAlive(pid);
}

/**
 * A running update ends here: `failed` on a non-zero exit code, `done` once its installer has exited and this daemon
 * runs the target version, `failed` when stale with no installer alive. While the installer lives the update stays
 * running, also after the restart into the new version, so a second update cannot take its files (CXC-2).
 */
function checkRunning(record: UpdateRecord, { paths, ownVersion, now, staleMs }: TrackerOptions, write: Writer): UpdateRecord {
  const code = readExitCode(paths.exitFile);
  if (code !== null && code !== 0) return write.save("failed", lastLogLine(paths.logFile) ?? `the installer exited with code ${code}`, record.version);
  if (installerRuns(paths.pidFile)) return record;
  if (record.version === ownVersion) return write.save("done", null, record.version);
  const started = record.at === null ? now().getTime() : Date.parse(record.at);
  if (now().getTime() - started > staleMs) return write.save("failed", `the installer did not finish within ${Math.round(staleMs / MS_PER_MINUTE)} minutes`, record.version);
  return record;
}

export function createTracker(options: TrackerOptions): UpdateTracker {
  const { paths, now } = options;
  const write: Writer = {
    save(state, message, version): UpdateRecord {
      const next = { state, message, version, at: now().toISOString() };
      writeJsonState(paths.stateFile, next);
      return next;
    },
  };
  // The new daemon process starts here: a running update whose target is this very version is done once its installer has exited.
  let record = readJsonState(paths.stateFile, recordSchema, "update state", IDLE);
  return {
    current(): UpdateRecord {
      if (record.state === "running") record = checkRunning(record, options, write);
      return record;
    },
    begin(version): void {
      mkdirSync(paths.dir, { recursive: true, mode: PRIVATE_DIR_MODE });
      rmSync(paths.exitFile, { force: true });
      rmSync(paths.pidFile, { force: true });
      rmSync(paths.logFile, { force: true });
      record = write.save("running", null, version);
    },
    fail(message): void {
      record = write.save("failed", message, record.version);
    },
  };
}

