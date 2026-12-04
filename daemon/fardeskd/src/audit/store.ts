// Append-only audit log (audit.jsonl, mode 600): who did what, never any message text. Rotates at a fixed size.
import * as fs from "node:fs";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { createLogger, stderrSink } from "../core/log.js";
import type { Logger } from "../core/log.js";
import { PRIVATE_DIR_MODE, PRIVATE_FILE_MODE } from "../config/fileModes.js";

export const AUDIT_FILE = "audit.jsonl";
/** Rejected pairings and bearers (no device id), rotated on their own. */
export const UNAUTHENTICATED_AUDIT_FILE = "audit-unauthenticated.jsonl";
export const AUDIT_MAX_BYTES = 1_000_000;
const ROTATED_SUFFIX = ".1";

export const auditEntrySchema = z.strictObject({
  time: z.iso.datetime(),
  /** `pairing_failed` is a rejected pairing attempt; `pairing_locked` is a pairing window closed by 5 wrong codes; `pairing_opened` is a pairing window opened (deviceName says by whom); `devices_revoked` names the devices a revoke took (beside its `request` line); `request` is every other state-changing call. */
  event: z.enum(["request", "pairing_failed", "pairing_locked", "pairing_opened", "devices_revoked"]),
  deviceId: z.string().min(1).nullable(),
  method: z.string().min(1),
  route: z.string().min(1),
  sessionId: z.string().min(1).nullable(),
  result: z.number().int(),
  ip: z.string().min(1),
  /** Only on a request a hub forwarded for a paired device (the hub's master token is `deviceId`): the paired device that acted. Rows without it stay valid. */
  actingDevice: z.string().min(1).optional(),
  /** Only on a pairing refused for its caller: the caller's tailnet device name. */
  peer: z.string().min(1).optional(),
  /** Only on `pairing_opened`: the name of the device (or "master token") that opened the window. */
  deviceName: z.string().min(1).optional(),
  /** Only on `devices_revoked`: the id of every device that went (never a token). */
  revokedIds: z.array(z.string().min(1)).optional(),
  /** Only on `devices_revoked`: the ids among `revokedIds` that went through the pairing chain (SEC-04). */
  chainedIds: z.array(z.string().min(1)).optional(),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;
export type AuditInput = Omit<AuditEntry, "time">;

export type AuditLog = { record(input: AuditInput): void };

/** The file calls the log makes; a test hands in counting wrappers around the real ones. */
export type AuditFiles = Pick<typeof fs, "appendFileSync" | "chmodSync" | "existsSync" | "mkdirSync" | "renameSync" | "statSync">;

export type AuditOptions = { stateDir: string; now?: () => Date; maxBytes?: number; files?: AuditFiles; log?: Logger };

/** What the log knows about a file it already prepared: how many bytes it holds, counted as they are appended. */
type FileState = { bytes: number };

/** Once per file: its folder, its mode and its current size. A new file is created with the private mode by the first append. */
function prepare(files: AuditFiles, path: string): FileState {
  files.mkdirSync(dirname(path), { recursive: true, mode: PRIVATE_DIR_MODE });
  if (!files.existsSync(path)) return { bytes: 0 };
  files.chmodSync(path, PRIVATE_FILE_MODE);
  return { bytes: files.statSync(path).size };
}

export function createAuditLog(options: AuditOptions): AuditLog {
  const now = options.now ?? ((): Date => new Date());
  const maxBytes = options.maxBytes ?? AUDIT_MAX_BYTES;
  const files = options.files ?? fs;
  const prepared = new Map<string, FileState>();
  const log = options.log ?? createLogger(stderrSink, now);
  const write = (input: AuditInput): void => {
    // Callers without a valid bearer get their own file: flooding it cannot rotate the authenticated trail away.
    const path = join(options.stateDir, input.deviceId === null ? UNAUTHENTICATED_AUDIT_FILE : AUDIT_FILE);
    const state = prepared.get(path) ?? prepare(files, path);
    prepared.set(path, state);
    if (state.bytes >= maxBytes) {
      files.renameSync(path, `${path}${ROTATED_SUFFIX}`);
      state.bytes = 0;
    }
    const line = `${JSON.stringify({ time: now().toISOString(), ...input } satisfies AuditEntry)}\n`;
    files.appendFileSync(path, line, { mode: PRIVATE_FILE_MODE });
    state.bytes += Buffer.byteLength(line);
  };
  return {
    // The row is written after the request ran (and after a pairing code was spent): a log that cannot be written is
    // reported loudly and never replaces the real answer.
    record(input): void {
      try {
        write(input);
      } catch (error) {
        log.error("audit_write_failed", { route: input.route, result: input.result, error: error instanceof Error ? error.message : "unknown" });
      }
    },
  };
}

function readLines(path: string): string[] {
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter((line) => line !== "") : [];
}

function readFile(stateDir: string, file: string): AuditEntry[] {
  const path = join(stateDir, file);
  return [...readLines(`${path}${ROTATED_SUFFIX}`), ...readLines(path)].map((line) => auditEntrySchema.parse(JSON.parse(line)));
}

/** Both logs merged in time order (each: the rotated file first, then the current one); entries older than `since` are skipped. */
export function readAudit(stateDir: string, since: Date | null): AuditEntry[] {
  const entries = [...readFile(stateDir, AUDIT_FILE), ...readFile(stateDir, UNAUTHENTICATED_AUDIT_FILE)]
    .sort((left, right) => left.time.localeCompare(right.time));
  return since === null ? entries : entries.filter((entry) => new Date(entry.time) >= since);
}
