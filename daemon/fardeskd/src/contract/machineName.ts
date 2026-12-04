// The display name of a machine (feature "machine-display-name"). The configured name stays the identity everywhere
// it routes; the display name is only what people and the coordinator read.
import { z } from "zod";

export const MAX_DISPLAY_NAME_LENGTH = 40;

/** A display name: 1 to 40 characters. Shown in `Machine.displayName` and `HubMachine.displayName`; absent = the configured name is shown. */
export const machineDisplayNameSchema = z.string().min(1).max(MAX_DISPLAY_NAME_LENGTH);

/** `POST /v1/machine/name`: `name` null or empty goes back to the configured name. */
export const machineNameRequestSchema = z.object({ name: z.string().max(MAX_DISPLAY_NAME_LENGTH).nullable() });
