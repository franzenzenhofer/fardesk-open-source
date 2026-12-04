// The failure records as the server and the Coordinator use them: write one for a failed request, read one by id.
import { join } from "node:path";
import type { Machine } from "../contract/schema.js";
import { errorFields } from "../core/errorFields.js";
import { recentLogLines } from "../core/log.js";
import type { Logger } from "../core/log.js";
import { draftOf, recordsFailure } from "./build.js";
import type { FailedRequest } from "./build.js";
import { FAILURES_FILE } from "./record.js";
import type { FailureDraft, FailureRecord } from "./record.js";
import { createFailureStore } from "./store.js";

export type FailureServices = {
  /** Writes a record when this failure gets one (failures/build.ts) and answers its id; null when it gets none or the write failed. */
  recordFailure(failed: FailedRequest): string | null;
  /** One record of this computer; `not_found` for an id it does not keep. */
  failure(id: string): FailureRecord;
  /** Notes on one record the issue it was reported in (feature "bug-reports", POST /v1/failures/:id/issue); `not_found` like `failure`. */
  noteFailureIssue(id: string, issue: string): void;
};

export type FailureServiceOptions = { stateDir: string; machine: () => Pick<Machine, "version" | "agents">; log: Logger; now?: () => Date };

const UNKNOWN = "unknown";

/** The daemon, Node, the system and each coding agent; a machine that cannot say still gets a record. */
export function versionsOf(machine: () => Pick<Machine, "version" | "agents">): FailureDraft["versions"] {
  const base = { node: process.version, platform: `${process.platform} ${process.arch}` };
  try {
    const facts = machine();
    return { ...base, daemon: facts.version, agents: Object.fromEntries((facts.agents ?? []).map((agent) => [agent.id, agent.version])) };
  } catch {
    return { ...base, daemon: UNKNOWN, agents: {} };
  }
}

export function createFailureServices({ stateDir, machine, log, now = (): Date => new Date() }: FailureServiceOptions): FailureServices {
  const store = createFailureStore({ path: join(stateDir, FAILURES_FILE), now, log });
  return {
    recordFailure(failed): string | null {
      if (!recordsFailure(failed)) return null;
      // The lines before the failure: taken first, before anything here writes a line of its own.
      const lines = recentLogLines();
      try {
        const id = store.add(draftOf(failed, { versions: versionsOf(machine), log: lines }));
        log.info("failure_recorded", { id, route: `${failed.method} ${failed.path}`, code: failed.code });
        return id;
      } catch (error) {
        // A record that cannot be written never changes the answer: the request still fails with its own error.
        log.warn("failure_record_failed", errorFields(error));
        return null;
      }
    },
    failure: (id) => store.get(id),
    noteFailureIssue(id, issue): void {
      store.noteIssue(id, issue);
      log.info("failure_issue_noted", { id, issue });
    },
  };
}
