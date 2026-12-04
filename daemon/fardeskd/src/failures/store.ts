// The failure records of this computer: one JSON state file (mode 600, core/jsonState.ts) with the newest 50 records.
// The same failure again within a minute (an app that retries) counts as a repeat of its record instead of pushing the
// other records out.
import { randomBytes } from "node:crypto";
import { FardeskError } from "../core/errors.js";
import { readJsonState, writeJsonState } from "../core/jsonState.js";
import type { Logger } from "../core/log.js";
import { MS_PER_MINUTE } from "../core/time.js";
import { MAX_FAILURES, failureFileSchema } from "./record.js";
import type { FailureDraft, FailureRecord } from "./record.js";

/** A repeat counts only this soon after the record's last time. */
export const REPEAT_WINDOW_MS = MS_PER_MINUTE;
const ID_BYTES = 8;
/** An unknown id is named in the refusal only this far: it is whatever the caller sent. */
const ID_SHOWN_CHARS = 40;

export type FailureStore = {
  /** Stores the draft (or counts it as a repeat of the newest record) and answers the record's id. */
  add(draft: FailureDraft): string;
  /** The record with this id; `not_found` for an id this computer does not keep (never written, or one of the older ones). */
  get(id: string): FailureRecord;
  /** Notes the issue the record was reported in (feature "bug-reports"); `not_found` like `get`. */
  noteIssue(id: string, issue: string): void;
};

export type FailureStoreOptions = { path: string; now: () => Date; log: Pick<Logger, "warn">; newId?: () => string };

export const newFailureId = (): string => `f-${randomBytes(ID_BYTES).toString("hex")}`;

const sameFailure = (record: FailureRecord, draft: FailureDraft): boolean =>
  record.route === draft.route && record.code === draft.code && record.message === draft.message && record.error.message === draft.error.message;

const readRecords = (path: string): FailureRecord[] => readJsonState(path, failureFileSchema, "failure records", { records: [] }).records;

/** A broken file must never stop the next record: it is started again, and the log says so. */
function readForWrite(path: string, log: Pick<Logger, "warn">): FailureRecord[] {
  try {
    return readRecords(path);
  } catch (error) {
    log.warn("failure_records_reset", { path, reason: error instanceof Error ? error.message : String(error) });
    return [];
  }
}

export function createFailureStore({ path, now, log, newId = newFailureId }: FailureStoreOptions): FailureStore {
  return {
    add(draft): string {
      const records = readForWrite(path, log);
      const at = now();
      const newest = records.at(-1);
      if (newest !== undefined && sameFailure(newest, draft) && at.getTime() - Date.parse(newest.lastAt) <= REPEAT_WINDOW_MS) {
        records[records.length - 1] = { ...newest, repeats: newest.repeats + 1, lastAt: at.toISOString() };
        writeJsonState(path, { records });
        return newest.id;
      }
      const record: FailureRecord = { id: newId(), at: at.toISOString(), ...draft, repeats: 0, lastAt: at.toISOString() };
      writeJsonState(path, { records: [...records, record].slice(-MAX_FAILURES) });
      return record.id;
    },
    get: (id) => find(readRecords(path), id),
    noteIssue(id, issue): void {
      const records = readRecords(path);
      const record = find(records, id);
      writeJsonState(path, { records: records.map((other) => (other === record ? { ...record, issue } : other)) });
    },
  };
}

function find(records: FailureRecord[], id: string): FailureRecord {
  const found = records.find((record) => record.id === id);
  if (found === undefined) throw new FardeskError("not_found", `no failure record ${id.slice(0, ID_SHOWN_CHARS)} on this computer: it keeps the newest ${MAX_FAILURES}`);
  return found;
}
