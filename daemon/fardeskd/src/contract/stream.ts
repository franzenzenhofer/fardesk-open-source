// The events of the live stream (`GET /v1/stream`). Re-exported by contract/schema.ts.
import { z } from "zod";
import { activitySchema } from "./activity.js";
import { machineSchema } from "./machine.js";
import { sessionSummarySchema } from "./session.js";
import { isoTimestamp } from "./states.js";

export const streamEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hello"), machine: machineSchema, sessions: z.array(sessionSummarySchema) }),
  z.object({ type: z.literal("session"), session: sessionSummarySchema }),
  z.object({ type: z.literal("activity"), sessionId: z.string().min(1), activity: activitySchema }),
  z.object({ type: z.literal("ping"), ts: isoTimestamp }),
]);
