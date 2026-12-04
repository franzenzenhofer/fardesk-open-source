// A message the hub keeps for a computer that is away (feature "hub-message-queue", #261). Re-exported by contract/schema.ts.
import { z } from "zod";
import { isoTimestamp } from "./states.js";

/**
 * The request header an app sends with `POST /m/<machine>/v1/sessions/:id/message` to ask the hub to keep the message
 * when that computer is away. Any value but "1" is no ask. Without it (an older app) the hub answers 503 `machine_offline`
 * as before and the app keeps the message itself. A computer reached without a hub never reads it.
 */
export const HUB_QUEUE_HEADER = "x-fardesk-hub-queue";
export const HUB_QUEUE_ASK = "1";

/** In the 202 answer of a message the hub keeps: where it waits and under which id the app can follow it. */
export const hubHeldSchema = z.object({
  /** The hub's own name. */
  hub: z.string().min(1),
  /** The computer the message is for. */
  machine: z.string().min(1),
  sessionId: z.string().min(1),
  clientMessageId: z.string().min(1).max(100),
});

/**
 * "held": the hub keeps it until the computer is back. "delivered": the computer took it (2xx). "failed": the computer
 * refused it for good (a 4xx); `reason` is its words. An older app reads an unknown state and keeps waiting.
 */
export const hubMessageStateSchema = z.enum(["held", "delivered", "failed"]);

export const hubMessageOutcomeSchema = z.object({
  clientMessageId: z.string().min(1).max(100),
  machine: z.string().min(1),
  sessionId: z.string().min(1),
  state: hubMessageStateSchema,
  /** Only with "failed": why, in the computer's words. */
  reason: z.string().min(1).optional(),
  /** When the hub took it ("held") or when it learnt the end ("delivered", "failed"). */
  at: isoTimestamp,
});

/** `GET /v1/hub/messages`: the messages of the calling device the hub keeps, and the ends of the ones it kept lately. */
export const hubMessageListSchema = z.object({ messages: z.array(hubMessageOutcomeSchema) });
