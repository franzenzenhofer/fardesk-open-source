// The hub's side of a message an app asked it to keep (feature "hub-message-queue", #261): which request may be kept, and
// the 202 that says the hub has it. When it is kept is the route's business (hub/routes.ts): the member is away, a message
// for the same chat already waits on the hub, or the forward got no answer at all.
import type { Context } from "hono";
import { HUB_QUEUE_ASK, HUB_QUEUE_HEADER } from "../contract/hubMessages.js";
import { messageRequestSchema } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import type { AppEnv } from "../server/context.js";
import type { HeldMessage } from "./heldMessages.js";
import type { Hub } from "./hub.js";
import type { PeerMonitor } from "./monitor.js";
import { isSessionRoute } from "./transferRoutes.js";

export const MESSAGE_SEGMENT = "message";
const ACCEPTED = 202;

function parsedMessage(body: Uint8Array | undefined): { clientMessageId: string } | null {
  if (body === undefined) return null;
  try {
    const parsed = messageRequestSchema.safeParse(JSON.parse(new TextDecoder().decode(body)));
    return parsed.success && parsed.data.clientMessageId !== undefined ? { clientMessageId: parsed.data.clientMessageId } : null;
  } catch {
    return null;
  }
}

/**
 * The message as the hub would keep it, or null when this request may not be kept: not a message, no ask from the app
 * (an older app keeps today's 503), or no client message id (without one a second copy could not be told apart).
 */
export function keepable(c: Context<AppEnv>, path: string, body: Uint8Array | undefined, headers: Record<string, string>): HeldMessage | null {
  if (c.req.method !== "POST" || !isSessionRoute(path, MESSAGE_SEGMENT) || c.req.header(HUB_QUEUE_HEADER) !== HUB_QUEUE_ASK) return null;
  const message = parsedMessage(body);
  const sessionId = path.split("/")[3];
  if (message === null || sessionId === undefined || body === undefined) return null;
  return { ...message, sessionId, device: c.get("deviceId"), path, headers, body: new TextDecoder().decode(body), heldAt: new Date().toISOString() };
}

/** Keeps the message and answers 202 with where it waits; a full queue for the member is today's 503 (the app keeps it). */
export function keep(c: Context<AppEnv>, hub: Hub, peer: PeerMonitor, message: HeldMessage): Response {
  if (hub.held.hold(peer.name, message) === "full") {
    throw new FardeskError("machine_offline", `${peer.name} is offline and the hub already keeps as many messages for it as it can; this one waits on your device`);
  }
  // Kept behind an earlier one while the member answers: the hand-over runs now, in order.
  if (peer.status().online) void hub.messages.replay(peer.name);
  return c.json({ ok: true, heldOnHub: { hub: hub.name, machine: peer.name, sessionId: message.sessionId, clientMessageId: message.clientMessageId } }, ACCEPTED);
}
