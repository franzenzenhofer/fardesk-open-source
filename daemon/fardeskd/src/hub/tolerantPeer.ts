// What the hub reads from a peer. A newer 4.x peer may send an agent id this hub has never heard of, an activity kind it
// does not know, an enum value it does not know and fields it does not know yet: all of it must reach the clients
// untouched (VERSIONING.md, tolerant reading). So the hub checks only what it itself needs (ids, kinds, a few facts),
// keeps unknown keys, and parses sessions one by one: a session it cannot read is skipped and logged, never the whole list.
import { z } from "zod";
import { CONTRACT_VERSION, machineOsSchema, sessionSummarySchema } from "../contract/schema.js";
import { machineDistroSchema } from "../contract/states.js";

/** The facts the hub reads from `/v1/machine`; every other field, and every enum value inside it, passes through. */
export const peerMachineSchema = z.looseObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  name: z.string().min(1),
  hostname: z.string().min(1),
  version: z.string().min(1),
  os: z.string().optional(),
  distro: z.string().optional(),
  displayName: z.string().optional(),
  coordinatorEnabled: z.boolean().optional().catch(undefined),
});
export type PeerMachine = z.infer<typeof peerMachineSchema>;

/** The machine's OS when it is one this hub knows; a newer peer's new OS is shown without one. */
export const knownOs = (machine: PeerMachine | null): z.infer<typeof machineOsSchema> | undefined => {
  const parsed = machineOsSchema.safeParse(machine?.os);
  return parsed.success ? parsed.data : undefined;
};

/** The peer's Linux distribution when it is a plain word (feature "os-distro"). */
export const knownDistro = (machine: PeerMachine | null): string | undefined => {
  const parsed = machineDistroSchema.safeParse(machine?.distro);
  return parsed.success ? parsed.data : undefined;
};

export const peerSessionSchema = sessionSummarySchema.loose();
export type PeerSession = z.infer<typeof peerSessionSchema>;

/** A row of a session's feed: the hub needs its id and kind (a request row is dropped once answered), nothing else. */
export const peerActivitySchema = z.looseObject({ id: z.string().min(1), kind: z.string().min(1) });
export type PeerActivity = z.infer<typeof peerActivitySchema>;

export const peerActivityPageSchema = z.looseObject({ items: z.array(peerActivitySchema), nextBefore: z.string().min(1).nullable() });
export type PeerActivityPage = z.infer<typeof peerActivityPageSchema>;

const envelopeSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hello"), machine: peerMachineSchema, sessions: z.array(z.unknown()) }),
  z.object({ type: z.literal("session"), session: z.unknown() }),
  z.object({ type: z.literal("activity"), sessionId: z.string().min(1), activity: peerActivitySchema }),
  z.object({ type: z.literal("ping"), ts: z.iso.datetime() }),
]);

export type PeerStreamEvent =
  | { type: "hello"; machine: PeerMachine; sessions: PeerSession[] }
  | { type: "session"; session: PeerSession }
  | { type: "activity"; sessionId: string; activity: PeerActivity }
  | { type: "ping"; ts: string };

/** The sessions of `raw` the hub can read, in order; `skipped` is told once per session it cannot. */
export function readPeerSessions(raw: readonly unknown[], skipped: (reason: string) => void): PeerSession[] {
  return raw.flatMap((entry) => {
    const parsed = peerSessionSchema.safeParse(entry);
    if (parsed.success) return [parsed.data];
    skipped(parsed.error.issues[0]?.message ?? "unreadable session");
    return [];
  });
}

/** One stream event, or null when its envelope is not one the hub knows (the raw text still goes on to the clients). */
export function readPeerEvent(raw: unknown, skipped: (reason: string) => void): PeerStreamEvent | null {
  const envelope = envelopeSchema.safeParse(raw);
  if (!envelope.success) return null;
  const event = envelope.data;
  if (event.type === "hello") return { ...event, sessions: readPeerSessions(event.sessions, skipped) };
  if (event.type !== "session") return event;
  const [session] = readPeerSessions([event.session], skipped);
  return session === undefined ? null : { type: "session", session };
}
