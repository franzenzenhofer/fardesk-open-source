// The cold question in front of the agents' message action (#237; the rule and the question: permissions/coldGate.ts).
// The answer is carried out with the agent's own actions: a stopped chat is resumed first, then /compact, or /clear and
// the messages go to the new id. Attachments are kept as ids and read at sending time, under the chat they were sent to.
import type { AgentActions } from "../agents/types.js";
import type { StoredAttachment } from "../attachments/store.js";
import type { Config } from "../config/config.js";
import type { Activity, SessionSummary } from "../contract/schema.js";
import type { Logger } from "../core/log.js";
import type { Broker } from "../permissions/broker.js";
import type { SessionStore } from "../sessions/store.js";
import { createColdGate, type ColdChoice, type ColdGate, type ColdGateDeps } from "../permissions/coldGate.js";
import { coldStateFile, type HeldMessage } from "../permissions/coldState.js";

export type ColdActions = Required<Pick<AgentActions, "message" | "clear" | "compact" | "resume">>;
/** How the answer reaches the agent: its actions for the chat, and the chat's stored attachments by id. */
export type ColdRelease = { actions(sessionId: string): ColdActions; attached(sessionId: string, ids: string[]): readonly StoredAttachment[] };

export type ColdWiring = Pick<ColdGateDeps, "log" | "limits" | "now" | "state"> & {
  summary(sessionId: string): SessionSummary | undefined;
  /** The chat's transcript rows: a message whose send began before a restart is looked up there (#239). */
  rows(sessionId: string): readonly Activity[];
  /** Reads the sessions again: the answered question must no longer make the chat wait when the message is typed in. */
  refresh(): void;
  /** Registers what runs when the daemon stops (before the broker withdraws every open question). */
  onClose(close: () => void): void;
  /** Registers what runs when devices are revoked or sign out, here or on the hub (L-6): their held messages are dropped. */
  onSendersGone?: (forget: (deviceIds: readonly string[]) => void) => void;
};

/** Devices that were revoked or signed out: told by this machine's auth and by the hub's forget call, heard by the cold question. */
export type SendersGone = { listen(forget: (deviceIds: readonly string[]) => void): void; tell(deviceIds: readonly string[]): void };

export function sendersGone(): SendersGone {
  const listeners: ((deviceIds: readonly string[]) => void)[] = [];
  return {
    listen: (forget): void => { listeners.push(forget); },
    tell: (deviceIds): void => { for (const forget of listeners) forget(deviceIds); },
  };
}

/** The daemon's own wiring: the limits of the config, the state folder, the facts of the session list. */
export function coldWiringOf(config: Pick<Config, "coldResume" | "stateDir">, store: Pick<SessionStore, "find" | "refresh" | "activities">, log: Logger, onClose: ColdWiring["onClose"]): ColdWiring {
  return {
    log, limits: config.coldResume, now: Date.now, state: coldStateFile(config.stateDir), onClose,
    summary: (sessionId) => store.find(sessionId)?.summary,
    // A chat the store does not list (yet, right after a start) has no rows to look in; the send checks again later.
    rows: (sessionId) => (store.find(sessionId) === undefined ? [] : store.activities(sessionId)),
    refresh: (): void => { store.refresh(); },
  };
}

/** Only an idle chat reads the message now: a busy one keeps its cache warm, an ended one refuses messages anyway. */
const factsOf = (summary: SessionSummary | undefined): SessionSummary | null => (summary?.status === "idle" ? summary : null);
const isRunning = (summary: SessionSummary | undefined): boolean => summary !== undefined && summary.status !== "ended";

/** How far before the send a transcript line may be stamped: one clock, but a line may carry whole seconds. */
export const ARRIVAL_SLACK_MS = 1000;

/**
 * The user rows of a chat that hold the message's words. Contained, not equal: Claude Code joins queued messages into one
 * user turn, and the attachment lines follow the text.
 */
function rowsHolding(rows: readonly Activity[], text: string): Activity[] {
  const words = text.trim();
  // A message without words (attachments only) is in every row: nothing tells it apart, so it never counts as arrived.
  // Sent twice is seen by the owner, a message dropped on a guess is not.
  if (words === "") return [];
  return rows.filter((row) => row.kind === "user" && row.text.includes(words));
}

/** The message is a user row of its chat written since its send began, and not one that held the same words before it (CXG-7). */
function arrivedIn(rows: readonly Activity[], text: string, sending: NonNullable<HeldMessage["sending"]>): boolean {
  const before = new Set(sending.seen ?? []);
  return rowsHolding(rows, text).some((row) => !before.has(row.id) && Date.parse(row.ts) >= sending.since - ARRIVAL_SLACK_MS);
}

async function carryOut(actions: ColdActions, sessionId: string, choice: ColdChoice): Promise<string> {
  if (choice === "new_conversation") return actions.clear(sessionId);
  if (choice === "compact") await actions.compact(sessionId);
  return sessionId;
}

export function coldMessages(broker: Broker, wiring: ColdWiring, release: ColdRelease): ColdGate {
  const gate = createColdGate({
    broker, log: wiring.log, limits: wiring.limits, now: wiring.now, state: wiring.state,
    facts: (sessionId) => factsOf(wiring.summary(sessionId)),
    arrived: ({ text, sending }) => sending !== undefined && arrivedIn(wiring.rows(sending.sessionId), text, sending),
    seen: (sessionId, { text }) => rowsHolding(wiring.rows(sessionId), text).map((row) => row.id),
    async prepare(sessionId, choice) {
      wiring.refresh();
      // The actions are asked for before /clear: the new id is not listed yet, the agent stays the same.
      const actions = release.actions(sessionId);
      if (!isRunning(wiring.summary(sessionId))) await actions.resume(sessionId);
      const target = await carryOut(actions, sessionId, choice);
      return { target, send: async ({ text, attachmentIds }): Promise<unknown> => actions.message(target, text, release.attached(sessionId, attachmentIds)) };
    },
  });
  wiring.onClose(() => { gate.close(); });
  wiring.onSendersGone?.((deviceIds) => { gate.forget(deviceIds); });
  return gate;
}
