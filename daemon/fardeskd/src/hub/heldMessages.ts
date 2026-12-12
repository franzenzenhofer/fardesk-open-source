// Messages the hub keeps for a member that is away (feature "hub-message-queue", #261), and what became of the ones it
// kept: per member in the order they came, in a small JSON file (same helper as the pending deliveries) so a restart of
// the hub loses none. A member that stays away long cannot grow the file without end: past the limit the hub refuses to
// keep another message for it (the app then keeps it itself and says it waits); a message it keeps is never dropped.
import { z } from "zod";
import type { HubMessageOutcome } from "../contract/schema.js";
import { hubMessageOutcomeSchema } from "../contract/schema.js";
import { readJsonState, writeJsonState } from "../core/jsonState.js";
import { deliverySchema } from "./pendingDeliveries.js";
import { MS_PER_SECOND } from "../core/time.js";

/** The request as the pending deliveries keep one (path, headers, body as text, handed to the member unchanged). */
export const heldMessageSchema = deliverySchema.pick({ path: true, headers: true, body: true }).extend({
  clientMessageId: z.string().min(1),
  sessionId: z.string().min(1),
  /** The device that sent it: only that device reads its outcome. */
  device: z.string().min(1),
  heldAt: z.string().min(1),
});

export type HeldMessage = z.infer<typeof heldMessageSchema>;

const endSchema = hubMessageOutcomeSchema.extend({ device: z.string().min(1) });
type End = z.infer<typeof endSchema>;

const fileSchema = z.object({ held: z.record(z.string(), z.array(heldMessageSchema)), ends: z.array(endSchema) });

/** Per member: at most this many messages ... */
export const MAX_HELD_PER_MEMBER = 200;
/** ... and at most this many bytes of their bodies together (a single message may be up to 1 MB). */
export const MAX_HELD_BYTES_PER_MEMBER = 8_000_000;
/** How long the end of a kept message stays readable for its app. */
export const END_KEPT_MS = 24 * 60 * 60 * MS_PER_SECOND;
/** At most this many ends in the file; the oldest go first. */
export const MAX_ENDS = 1000;

export type HeldMessagesOptions = { now?: () => number; maxPerMember?: number; maxBytesPerMember?: number };
export type MessageEnd = { state: "delivered" } | { state: "failed"; reason: string };

export type HeldMessages = {
  /** What is kept for `member`, oldest first. */
  list(member: string): HeldMessage[];
  /** Keeps the message; one with the same chat and client message id is replaced in its place. "full": not kept. */
  hold(member: string, message: HeldMessage): "held" | "full";
  /** True while a message for this chat of `member` is kept (a newer one must go behind it). */
  waits(member: string, sessionId: string): boolean;
  /** The member took it or refused it for good: it leaves the queue and its end is kept for its app. A failed write throws and changes nothing. */
  settle(member: string, message: HeldMessage, end: MessageEnd): void;
  /** Every kept message of `device` and the ends of the last day, oldest first. */
  outcomes(device: string): HubMessageOutcome[];
  /** These devices were revoked or signed out (DHP-4): their kept messages and ends go, for every member. Returns how many messages went; a failed write throws and changes nothing. */
  dropDevices(deviceIds: readonly string[]): number;
};

const same = (a: HeldMessage, b: HeldMessage): boolean => a.clientMessageId === b.clientMessageId && a.sessionId === b.sessionId;
const bytesOf = (messages: readonly HeldMessage[]): number => messages.reduce((sum, entry) => sum + Buffer.byteLength(entry.body), 0);
const countOf = (byMember: ReadonlyMap<string, readonly HeldMessage[]>): number => [...byMember.values()].reduce((sum, messages) => sum + messages.length, 0);

function heldOutcome(member: string, message: HeldMessage): HubMessageOutcome {
  return { clientMessageId: message.clientMessageId, machine: member, sessionId: message.sessionId, state: "held", at: message.heldAt };
}

function publicEnd(end: End): HubMessageOutcome {
  const { clientMessageId, machine, sessionId, state, reason, at } = end;
  return { clientMessageId, machine, sessionId, state, ...(reason === undefined ? {} : { reason }), at };
}

/** Kept again (sent again after it failed): its old end no longer says what it is. */
const withoutEndOf = (ends: readonly End[], member: string, message: HeldMessage): End[] =>
  ends.filter((end) => !(end.machine === member && end.clientMessageId === message.clientMessageId && end.sessionId === message.sessionId));

/** The message replaces one with the same chat and id in its place (keeping its age), else goes last. */
function withMessage(kept: readonly HeldMessage[], message: HeldMessage): HeldMessage[] {
  const index = kept.findIndex((entry) => same(entry, message));
  return index === -1 ? [...kept, message] : kept.map((entry, at) => (at === index ? { ...message, heldAt: entry.heldAt } : entry));
}

function endOf(member: string, message: HeldMessage, end: MessageEnd, at: number): End {
  const reason = end.state === "failed" ? { reason: end.reason } : {};
  return { clientMessageId: message.clientMessageId, machine: member, sessionId: message.sessionId, state: end.state, ...reason, at: new Date(at).toISOString(), device: message.device };
}

function outcomesOf(device: string, byMember: ReadonlyMap<string, readonly HeldMessage[]>, ends: readonly End[]): HubMessageOutcome[] {
  const held = [...byMember].flatMap(([member, messages]) => messages.filter((entry) => entry.device === device).map((entry) => heldOutcome(member, entry)));
  return [...held, ...ends.filter((end) => end.device === device).map(publicEnd)].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

type WithoutDevices = { byMember: Map<string, HeldMessage[]>; ends: End[]; dropped: number; changed: boolean };

/** The queue and the ends without anything of the `gone` devices; `dropped` counts the messages that went. */
function withoutDevices(byMember: ReadonlyMap<string, HeldMessage[]>, ends: readonly End[], gone: ReadonlySet<string>): WithoutDevices {
  const kept = new Map([...byMember].map(([member, messages]) => [member, messages.filter((entry) => !gone.has(entry.device))]));
  const keptEnds = ends.filter((end) => !gone.has(end.device));
  const dropped = countOf(byMember) - countOf(kept);
  return { byMember: kept, ends: keptEnds, dropped, changed: dropped > 0 || keptEnds.length < ends.length };
}

/** The ends of the last day: older ones are no longer read. */
const freshEnds = (all: readonly End[], now: () => number): End[] => all.filter((end) => now() - Date.parse(end.at) <= END_KEPT_MS);

const withMember = (byMember: ReadonlyMap<string, HeldMessage[]>, member: string, messages: HeldMessage[]): Map<string, HeldMessage[]> => new Map(byMember).set(member, messages);

type Limits = { now: () => number; maxCount: number; maxBytes: number };

const limitsOf = (options: HeldMessagesOptions): Limits => ({ now: options.now ?? Date.now, maxCount: options.maxPerMember ?? MAX_HELD_PER_MEMBER, maxBytes: options.maxBytesPerMember ?? MAX_HELD_BYTES_PER_MEMBER });

export function createHeldMessages(path: string, options: HeldMessagesOptions = {}): HeldMessages {
  const { now, maxCount, maxBytes } = limitsOf(options);
  const stored = readJsonState(path, fileSchema, "messages the hub keeps", { held: {}, ends: [] });
  let byMember = new Map(Object.entries(stored.held));
  let ends = stored.ends;
  // Memory changes only after the file took the change: a failed write throws and leaves both as they were.
  const commit = (nextByMember: Map<string, HeldMessage[]>, nextEnds: readonly End[]): void => {
    const keptEnds = freshEnds(nextEnds, now).slice(-MAX_ENDS);
    writeJsonState(path, { held: Object.fromEntries([...nextByMember].filter(([, kept]) => kept.length > 0)), ends: keptEnds });
    [byMember, ends] = [nextByMember, keptEnds];
  };
  return {
    list: (member) => [...(byMember.get(member) ?? [])],
    hold(member, message): "held" | "full" {
      const next = withMessage(byMember.get(member) ?? [], message);
      if (next.length > maxCount || bytesOf(next) > maxBytes) return "full";
      commit(withMember(byMember, member, next), withoutEndOf(ends, member, message));
      return "held";
    },
    waits: (member, sessionId) => (byMember.get(member) ?? []).some((entry) => entry.sessionId === sessionId),
    settle(member, message, end): void {
      commit(withMember(byMember, member, (byMember.get(member) ?? []).filter((entry) => !same(entry, message))), [...ends, endOf(member, message, end, now())]);
    },
    outcomes: (device) => outcomesOf(device, byMember, freshEnds(ends, now)),
    dropDevices(deviceIds): number {
      const next = withoutDevices(byMember, ends, new Set(deviceIds));
      if (next.changed) commit(next.byMember, next.ends);
      return next.dropped;
    },
  };
}
