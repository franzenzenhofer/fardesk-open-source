// Remembers which client message ids a session already accepted. The app resends a message when the reply was lost
// (bad mobile network); without this Claude would get the same instruction twice.
import type { MessageOutcome } from "../feed/messageOutcome.js";

export const DEDUPE_IDS_PER_SESSION = 200;
export const DEDUPE_MAX_AGE_MS = 60 * 60 * 1000;

type Entry = { at: number; outcome: Promise<MessageOutcome> };

export type MessageDedupe = {
  /** Runs `deliver` once per (session, id); a repeat gets the first answer and `onDuplicate` runs instead. A failed delivery is forgotten so a retry really delivers. */
  once(sessionId: string, clientMessageId: string, deliver: () => Promise<MessageOutcome>, onDuplicate: () => void): Promise<MessageOutcome>;
};

function prune(ids: Map<string, Entry>, now: number): void {
  for (const [id, entry] of ids) {
    if (now - entry.at > DEDUPE_MAX_AGE_MS || ids.size >= DEDUPE_IDS_PER_SESSION) ids.delete(id);
  }
}

export function createMessageDedupe(now: () => number = Date.now): MessageDedupe {
  const sessions = new Map<string, Map<string, Entry>>();
  return {
    once(sessionId, clientMessageId, deliver, onDuplicate): Promise<MessageOutcome> {
      const ids = sessions.get(sessionId) ?? new Map<string, Entry>();
      sessions.set(sessionId, ids);
      prune(ids, now());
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
  };
}
