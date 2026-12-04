// The reports an app sends and reads back (`/v1/telemetry`). Re-exported by contract/schema.ts.
import { z } from "zod";
import { isoTimestamp } from "./states.js";

export const telemetryReportSchema = z.object({
  id: z.uuid(),
  at: isoTimestamp,
  message: z.string().min(1),
  /** Absent = "error" (older apps). "event" = something that happened (screen opened, action done, push received), with timing. */
  kind: z.enum(["error", "event"]).optional(),
  /** How long the action took, for events like "open session" or "send message". */
  durationMs: z.number().int().nonnegative().optional(),
  code: z.string().min(1).optional(),
  area: z.string().min(1),
  machine: z.string().min(1).optional(),
  sessionId: z.string().min(1).optional(),
  appVersion: z.string().min(1),
  build: z.string().min(1),
  platform: z.string().min(1),
});
export const telemetryBatchSchema = z.object({ reports: z.array(telemetryReportSchema).min(1).max(200) });
/** `accepted` = newly stored, `duplicates` = ids the daemon already had. */
export const telemetryResultSchema = z.object({ accepted: z.number().int().nonnegative(), duplicates: z.number().int().nonnegative() });
export const telemetryListSchema =z.object({ reports: z.array(telemetryReportSchema) });
