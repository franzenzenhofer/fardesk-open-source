// The requests that wait for an answer, kept in the state folder (#240). A daemon restart used to forget them: the phone
// was left with a bare "permission prompt" and Fix it, while the dialog still waited in the terminal. Owner-only file,
// written atomically like the other state files. A file that cannot be read starts empty and is logged; a request in
// it is never answered on its own, only shown again.
import { z } from "zod";
import { permissionActivitySchema, questionActivitySchema } from "../contract/schema.js";
import { readJsonState, writeJsonState } from "../core/jsonState.js";
import type { Logger } from "../core/log.js";

export const REQUESTS_FILE = "requests.json";

const storedSchema = z.object({
  sessionId: z.string().min(1),
  /** What the hook asked about: the card's words and the terminal dialog's shape are rebuilt from it. */
  toolName: z.string().min(1),
  toolInput: z.unknown(),
  activity: z.discriminatedUnion("kind", [permissionActivitySchema, questionActivitySchema]),
});
const fileSchema = z.object({ requests: z.array(storedSchema) });

export type StoredRequest = z.infer<typeof storedSchema>;

export type RequestStore = {
  load(): StoredRequest[];
  /** Replaces what is kept with these requests (the open ones). */
  save(requests: StoredRequest[]): void;
};

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function createRequestStore(path: string, log: Logger): RequestStore {
  return {
    load(): StoredRequest[] {
      try {
        return readJsonState(path, fileSchema, "request file", { requests: [] }).requests;
      } catch (error) {
        log.warn("requests_file_unreadable", { path, error: messageOf(error) });
        return [];
      }
    },
    save(requests): void {
      try {
        writeJsonState(path, { requests });
      } catch (error) {
        log.error("requests_file_not_written", { path, error: messageOf(error) });
      }
    },
  };
}
