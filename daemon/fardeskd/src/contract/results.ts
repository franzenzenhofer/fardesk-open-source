// The small answers of the action routes. Kept apart from schema.ts, which re-exports them.
import { z } from "zod";
import { hubHeldSchema } from "./hubMessages.js";
import { IMAGE_HASH_PATTERN } from "./label.js";

/** `notice` (4.11.3): what went differently than asked, in plain words, e.g. a chat started without its terminal tab. */
export const actionResultSchema = z.object({ sessionId: z.string().min(1), notice: z.string().min(1).optional() });
export const okResultSchema = z.object({ ok: z.literal(true) });
/** The answer of POST /v1/sessions/:id/name (feature "generate-name"): the name the chat got. */
export const nameResultSchema = z.object({ ok: z.literal(true), name: z.string().min(1) });
export const imageResultSchema = z.object({ ok: z.literal(true), image: z.string().regex(IMAGE_HASH_PATTERN) });
/**
 * `queued: true` = the session was busy and will read the message after its current turn. `heldOnHub` (feature
 * "hub-message-queue", only in the hub's 202 answer to an app that asked for it): the computer is away and the hub keeps
 * the message until it is back; `GET /v1/hub/messages` tells what became of it.
 */
/**
 * `GET /v1/sessions/:id/messages/:clientMessageId` (feature "queued-watch", #446): what became of a message sent with that
 * id. queued = a working chat has it and the transcript does not show it yet; delivered = the transcript shows it; lost =
 * it never arrived (`reason` says why, `failureId` is the failure record to report or fix it from). 404 for an id this
 * computer does not remember (after a restart, after an hour): the app treats that as "not known".
 */
export const messageStateResultSchema = z.object({ ok: z.literal(true), state: z.enum(["queued", "delivered", "lost"]), reason: z.string().optional(), failureId: z.string().optional() });
export const messageResultSchema = z.object({ ok: z.literal(true), queued: z.boolean().optional(), heldOnHub: hubHeldSchema.optional() });
