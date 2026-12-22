// Remembers which client message ids a session already accepted. The app resends a message when the reply was lost
// (bad mobile network); without this Claude would get the same instruction twice. The Coordinator's prompts use it too
// (#325), with the start result as the answer.
// An answer "queued" is not final (#446): Claude Code holds a mid-turn message in its process, and an interrupt or a
// restart drops it. The id is remembered as long as the message may still arrive; once the daemon knows it was lost, a
// repeat of the id types it again.
// An id whose delivery is still on its way is never pruned, by count or by age (#474): its repeat would type it twice.
import type { MessageFate } from "../agents/types.js";
import { FardeskError } from "../core/errors.js";
import type { MessageOutcome } from "../feed/messageOutcome.js";

export const DEDUPE_IDS_PER_SESSION = 200;
export const DEDUPE_MAX_AGE_MS = 60 * 60 * 1000;

/** What the app can read about a message it sent with an id: queued = answered "queued" and not seen yet, delivered = the chat has it, lost = it never arrived. */
export type MessageState = { state: "queued" | "delivered" | "lost"; reason?: string; failureId?: string };

type Entry<T> = { at: number; inFlight: boolean; outcome: Promise<T>; answer: T | null; lost: { reason: string; failureId: string | null } | null; delivered: boolean };

export type MessageDedupe<T = MessageOutcome> = {
  /** Runs `deliver` once per (session, id); a repeat gets the first answer and `onDuplicate` runs instead. A failed delivery is forgotten so a retry really delivers; so is a message known to be lost. Rejects with `rate_limited` when every slot of the session is still on its way. */
  once(sessionId: string, clientMessageId: string, deliver: () => Promise<T>, onDuplicate: () => void): Promise<T>;
  /** What became of a message answered "queued" (a watch calls it, once): delivered stays remembered, lost is kept for `stateOf` until a repeat, anything else is forgotten. */
  settle(sessionId: string, clientMessageId: string, fate: MessageFate, detail: { reason: string; failureId: string | null }): void;
  /** The state of one message; null for an id this computer does not remember. */
  stateOf(sessionId: string, clientMessageId: string): MessageState | null;
  /** How many sessions it holds ids for. */
  sessions(): number;
};

function prune<T>(ids: Map<string, Entry<T>>, now: number): void {
  for (const [id, entry] of ids) {
    if (!entry.inFlight && now - entry.at > DEDUPE_MAX_AGE_MS) ids.delete(id);
  }
}

/** Room for one more id: the oldest finished one goes. False when every slot is still on its way. */
function makeRoom<T>(ids: Map<string, Entry<T>>): boolean {
  if (ids.size < DEDUPE_IDS_PER_SESSION) return true;
  const oldest = [...ids].find(([, entry]) => !entry.inFlight);
  return oldest !== undefined && ids.delete(oldest[0]);
}

/** Prunes every session, not only the one asked about, and drops a session left without ids: ended chats leave nothing. */
function pruneAll<T>(sessions: Map<string, Map<string, Entry<T>>>, now: number): void {
  for (const [sessionId, ids] of sessions) {
    prune(ids, now);
    if (ids.size === 0) sessions.delete(sessionId);
  }
}

function stateOfEntry<T>(entry: Entry<T>): MessageState {
  if (entry.lost !== null) return { state: "lost", reason: entry.lost.reason, ...(entry.lost.failureId === null ? {} : { failureId: entry.lost.failureId }) };
  if (entry.delivered) return { state: "delivered" };
  return { state: entry.answer === null || entry.answer === "queued" ? "queued" : "delivered" };
}

/** Delivers and remembers one id; a failed delivery is forgotten again. */
function remember<T>(ids: Map<string, Entry<T>>, clientMessageId: string, outcome: Promise<T>, at: number): Promise<T> {
  const entry: Entry<T> = { at, inFlight: true, outcome, answer: null, lost: null, delivered: false };
  ids.set(clientMessageId, entry);
  outcome.then(
    (answer) => { [entry.inFlight, entry.answer] = [false, answer]; },
    () => { if (ids.get(clientMessageId) === entry) ids.delete(clientMessageId); },
  );
  return outcome;
}

export function createMessageDedupe<T = MessageOutcome>(now: () => number = Date.now): MessageDedupe<T> {
  const sessions = new Map<string, Map<string, Entry<T>>>();
  const entryOf = (sessionId: string, id: string): Entry<T> | undefined => sessions.get(sessionId)?.get(id);
  return {
    once(sessionId, clientMessageId, deliver, onDuplicate): Promise<T> {
      pruneAll(sessions, now());
      const ids = sessions.get(sessionId) ?? new Map<string, Entry<T>>();
      sessions.set(sessionId, ids);
      const known = ids.get(clientMessageId);
      if (known !== undefined && known.lost === null) {
        onDuplicate();
        return known.outcome;
      }
      // A lost message typed again keeps its slot; only a new id needs one.
      if (known === undefined && !makeRoom(ids)) return Promise.reject(new FardeskError("rate_limited", "too many messages of this chat are still on their way, try again in a moment"));
      return remember(ids, clientMessageId, deliver(), now());
    },
    settle(sessionId, clientMessageId, fate, detail): void {
      const entry = entryOf(sessionId, clientMessageId);
      if (entry === undefined) return;
      if (fate === "delivered") entry.delivered = true;
      if (fate === "lost") entry.lost = detail;
      if (fate === "forgotten") sessions.get(sessionId)?.delete(clientMessageId);
    },
    stateOf(sessionId, clientMessageId): MessageState | null {
      const entry = entryOf(sessionId, clientMessageId);
      return entry === undefined ? null : stateOfEntry(entry);
    },
    sessions: (): number => sessions.size,
  };
}
