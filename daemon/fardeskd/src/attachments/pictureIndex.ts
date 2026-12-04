// The measured size and preview of every stored picture, by attachment id, in its own state file: measured once, never
// per request. `null` remembers a picture that could not be measured, so it is not tried again. A file of its own keeps
// the attachment index readable by an older daemon (that index is read strictly).
import { join } from "node:path";
import { z } from "zod";
import { readJsonState, writeJsonState } from "../core/jsonState.js";
import type { MeasuredPicture } from "./measure.js";

export const PICTURE_INDEX_FILE = "attachment-pictures.json";

const measuredSchema = z.strictObject({ width: z.number().int().positive(), height: z.number().int().positive(), blur: z.string().min(1) });
const indexSchema = z.strictObject({ pictures: z.record(z.string(), measuredSchema.nullable()) });

export type PictureIndex = {
  /** The facts of this attachment; null when it could not be measured; undefined when it was never measured. */
  get(attachmentId: string): MeasuredPicture | null | undefined;
  set(attachmentId: string, facts: MeasuredPicture | null): void;
};

/** Every value here can be measured again: a file that cannot be read starts the index afresh instead of stopping the daemon. */
function readIndex(path: string): z.infer<typeof indexSchema> {
  try {
    return readJsonState(path, indexSchema, "picture index", { pictures: {} });
  } catch {
    return { pictures: {} };
  }
}

export function createPictureIndex(stateDir: string): PictureIndex {
  const path = join(stateDir, PICTURE_INDEX_FILE);
  const index = readIndex(path);
  return {
    get: (attachmentId) => index.pictures[attachmentId],
    set(attachmentId, facts): void {
      index.pictures[attachmentId] = facts;
      writeJsonState(path, index);
    },
  };
}
