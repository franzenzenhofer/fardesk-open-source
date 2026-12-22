// The requests that wait for an answer, kept in the state folder (#240). A daemon restart used to forget them: the phone
// was left with a bare "permission prompt" and Fix it, while the dialog still waited in the terminal. Owner-only file,
// written atomically like the other state files. A file that cannot be read or parsed is set aside under a new name and
// never written over (#472); a request in it is never answered on its own, only shown again.
import { z } from "zod";
import { permissionActivitySchema, questionActivitySchema } from "../contract/schema.js";
import { readJsonState, setJsonStateAside, writeJsonState } from "../core/jsonState.js";
import type { Logger } from "../core/log.js";

export const REQUESTS_FILE = "requests.json";

const storedSchema = z.object({
  sessionId: z.string().min(1),
  /** What the hook asked about: the card's words and the terminal dialog's shape are rebuilt from it. */
  toolName: z.string().min(1),
  toolInput: z.unknown(),
  activity: z.discriminatedUnion("kind", [permissionActivitySchema, questionActivitySchema]),
});
/**
 * `confirming`: plans answered from the phone whose dialog was not seen to close (#525). A key of its own, so a daemon
 * from before it reads past them instead of showing an answered plan again.
 */
const fileSchema = z.object({ requests: z.array(z.unknown()), confirming: z.array(z.unknown()).default([]) });

export type StoredRequest = z.infer<typeof storedSchema>;
export type KeptRequests = { requests: StoredRequest[]; confirming: StoredRequest[] };

export type RequestStore = {
  load(): KeptRequests;
  /** Replaces what is kept with these requests (the open and the unconfirmed ones). */
  save(kept: KeptRequests): void;
};

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The entries that are what the file should hold, and how many are not. */
function validOf(entries: unknown[]): { valid: StoredRequest[]; damaged: number } {
  const valid = entries.flatMap((entry) => {
    const parsed = storedSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
  return { valid, damaged: entries.length - valid.length };
}

/** What the file holds that can be used; `intact` false when some or all of it could not be. */
function readKept(path: string): KeptRequests & { intact: boolean } {
  try {
    const file = readJsonState(path, fileSchema, "request file", { requests: [], confirming: [] });
    const requests = validOf(file.requests);
    const confirming = validOf(file.confirming);
    return { requests: requests.valid, confirming: confirming.valid, intact: requests.damaged + confirming.damaged === 0 };
  } catch {
    // The error's words can quote the file, which holds request text: they are not logged.
    return { requests: [], confirming: [], intact: false };
  }
}

export function createRequestStore(path: string, log: Logger): RequestStore {
  /** A damaged file that could not be set aside is the only copy: nothing is written until it is gone. */
  let blocked = false;
  const setAside = (): void => {
    try {
      log.warn("requests_file_unreadable", { path, keptAs: setJsonStateAside(path) });
    } catch (error) {
      blocked = true;
      log.warn("requests_file_unreadable", { path, error: messageOf(error) });
    }
  };
  return {
    load(): KeptRequests {
      const { requests, confirming, intact } = readKept(path);
      if (!intact) setAside();
      return { requests, confirming };
    },
    save(kept): void {
      if (blocked) return;
      try {
        writeJsonState(path, kept);
      } catch (error) {
        log.error("requests_file_not_written", { path, error: messageOf(error) });
      }
    },
  };
}
