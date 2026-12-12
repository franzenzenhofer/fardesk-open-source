// Remembers which client message ids a session already accepted. The app resends a message when the reply was lost
// (bad mobile network); without this Claude would get the same instruction twice. The Coordinator's prompts use it too
// (#325), with the start result as the answer.
import type { MessageOutcome } from "../feed/messageOutcome.js";

export const DEDUPE_IDS_PER_SESSION = 200;
export const DEDUPE_MAX_AGE_MS = 60 * 60 * 1000;

type Entry<T> = { at: number; outcome: Promise<T> };

export type MessageDedupe<T = MessageOutcome> = {
  /** Runs `deliver` once per (session, id); a repeat gets the first answer and `onDuplicate` runs instead. A failed delivery is forgotten so a retry really delivers. */
  once(sessionId: string, clientMessageId: string, deliver: () => Promise<T>, onDuplicate: () => void): Promise<T>;
  /** How many sessions it holds ids for. */
  sessions(): number;
};

function prune<T>(ids: Map<string, Entry<T>>, now: number): void {
  for (const [id, entry] of ids) {
    if (now - entry.at > DEDUPE_MAX_AGE_MS || ids.size >= DEDUPE_IDS_PER_SESSION) ids.delete(id);
  }
}

/** Prunes every session, not only the one asked about, and drops a session left without ids: ended chats leave nothing. */
function pruneAll<T>(sessions: Map<string, Map<string, Entry<T>>>, now: number): void {
  for (const [sessionId, ids] of sessions) {
    prune(ids, now);
    if (ids.size === 0) sessions.delete(sessionId);
  }
}

export function createMessageDedupe<T = MessageOutcome>(now: () => number = Date.now): MessageDedupe<T> {
  const sessions = new Map<string, Map<string, Entry<T>>>();
  return {
    once(sessionId, clientMessageId, deliver, onDuplicate): Promise<T> {
      pruneAll(sessions, now());
      const ids = sessions.get(sessionId) ?? new Map<string, Entry<T>>();
      sessions.set(sessionId, ids);
      const known = ids.get(clientMessageId);
      if (known !== undefined) {
        onDuplicate();
        return known.outcome;
      }
      const outcome = deliver();
      ids.set(clientMessageId, { at: now(), outcome });
      outcome.catch(() => { ids.delete(clientMessageId); });
      return outcome;
    },
    sessions: (): number => sessions.size,
  };
}
