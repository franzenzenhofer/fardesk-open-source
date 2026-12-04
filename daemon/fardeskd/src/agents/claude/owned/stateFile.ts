import { z } from "zod";
import { readJsonState, writeJsonState } from "../../../core/jsonState.js";

const entrySchema = z.strictObject({
  sessionId: z.string().min(1),
  cwd: z.string().min(1),
  model: z.string().min(1).nullable(),
});
const stateSchema = z.array(entrySchema);

export type OwnedEntry = z.infer<typeof entrySchema>;

export type StateFile = {
  read(): OwnedEntry[];
  write(entries: OwnedEntry[]): void;
};

/** The daemon's own list of the chats it runs: the shared state-file reader and atomic private writer (core/jsonState.ts). */
export function createStateFile(path: string): StateFile {
  return {
    read: (): OwnedEntry[] => readJsonState(path, stateSchema, "owned-session state file", []),
    write(entries): void {
      writeJsonState(path, entries);
    },
  };
}
