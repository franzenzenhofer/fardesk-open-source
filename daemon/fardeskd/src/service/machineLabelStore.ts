// The display name of this machine, kept in `machine-label.json` (strict JSON state, same helper as the label store).
// The configured name (config.name) is the identity; this is only what people and the coordinator read.
import { z } from "zod";
import { readJsonState, writeJsonState } from "../core/jsonState.js";
import { FardeskError } from "../core/errors.js";
import { MAX_DISPLAY_NAME_LENGTH, machineDisplayNameSchema } from "../contract/machineName.js";

const fileSchema = z.strictObject({ displayName: machineDisplayNameSchema.nullable() });

export type MachineLabelStore = {
  /** The display name, or null when the machine is shown under its configured name. */
  displayName(): string | null;
  /** Sets the name (trimmed); null or an empty text goes back to the configured name. Returns what is stored. */
  set(name: string | null): string | null;
};

/** Trimmed, with an empty text read as "no display name". Too long is refused with a plain message. */
export function normalizeDisplayName(raw: string | null): string | null {
  const trimmed = raw?.trim() ?? "";
  if (trimmed === "") return null;
  if (trimmed.length > MAX_DISPLAY_NAME_LENGTH) throw new FardeskError("invalid_request", `a machine name has at most ${MAX_DISPLAY_NAME_LENGTH} characters`);
  return trimmed;
}

export function createMachineLabelStore(path: string): MachineLabelStore {
  let stored: string | null = readJsonState(path, fileSchema, "machine label", { displayName: null }).displayName;
  return {
    displayName: () => stored,
    set(name): string | null {
      const next = normalizeDisplayName(name);
      writeJsonState(path, { displayName: next });
      stored = next;
      return next;
    },
  };
}
