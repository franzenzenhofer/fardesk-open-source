// Notices the two ways a session sits stuck without a request the phone could answer, so the notifier can say so:
// it waits at the computer (a dialog only the terminal shows) for longer than a moment, or it works without moving.
import type { SessionSummary } from "../contract/schema.js";
import { wholeMinutes } from "../core/elapsed.js";
import { needsOwner } from "../sessions/needsOwner.js";

export const STALLED_LEAD = "No progress for";

export type AttentionWatchDeps = {
  /** How long a wait at the computer must last before it is worth a push (a dialog answered at once is not). */
  terminalWaitAfterMs: number;
  /** The session as it is now, or undefined when it is gone. */
  current(sessionId: string): SessionSummary | undefined;
  /** A request of the session was handed off to the terminal: the hand-off push already said that it waits there. */
  alreadyToldWaiting(sessionId: string): boolean;
  now(): number;
  /** Sends the push; `body` is the full text for push content "full". */
  tell(sessionId: string, body: string): void;
};

/** `tracked`: how many entries the watch holds about sessions (an ended session leaves none). */
export type AttentionWatch = { onSession(session: SessionSummary): void; tracked(): number; close(): void };

/** A wait the owner dismissed from a phone (#260) is no wait worth a push. */
const waitsAtComputer = (session: SessionSummary): boolean => needsOwner(session) && session.waitingFor === "terminal";

/** One push per wait at the computer, once it has lasted `terminalWaitAfterMs`. */
function createWaitWatch(deps: AttentionWatchDeps): AttentionWatch {
  // An entry stays until its wait ends, so one wait is told once.
  const waiting = new Map<string, NodeJS.Timeout>();
  const tellIfStillWaiting = (sessionId: string): void => {
    const now = deps.current(sessionId);
    if (now !== undefined && waitsAtComputer(now) && !deps.alreadyToldWaiting(sessionId)) deps.tell(sessionId, now.summary);
  };
  return {
    onSession(session): void {
      if (!waitsAtComputer(session)) {
        clearTimeout(waiting.get(session.id));
        waiting.delete(session.id);
        return;
      }
      if (waiting.has(session.id)) return;
      const timer = setTimeout(() => { tellIfStillWaiting(session.id); }, deps.terminalWaitAfterMs);
      timer.unref();
      waiting.set(session.id, timer);
    },
    tracked: (): number => waiting.size,
    close(): void {
      for (const timer of waiting.values()) clearTimeout(timer);
      waiting.clear();
    },
  };
}

function stalledBody(session: SessionSummary, stalledSince: string, now: number): string {
  // The app's rule (whole minutes cut), so the push and the row of the chat name the same number.
  const lead = `${STALLED_LEAD} ${wholeMinutes(now - Date.parse(stalledSince))} min`;
  return session.summary === "" ? lead : `${lead}: ${session.summary}`;
}

/**
 * One push per stall: again only after the session moved and stalled anew. Never on the first sight of a turn (the
 * session did not work at the last look, or this watch never saw it): a stall needs a turn that has not moved for the
 * limit, so one that comes with the start of the turn counts from an older line (#236, a chat resumed after days).
 */
function createStallWatch(deps: AttentionWatchDeps): AttentionWatch {
  const stalled = new Set<string>();
  const working = new Set<string>();
  const observe = (session: SessionSummary): void => {
    const wasWorking = working.has(session.id);
    if (session.status === "working") working.add(session.id);
    else working.delete(session.id);
    const since = session.stalledSince;
    if (since === undefined) {
      stalled.delete(session.id);
      return;
    }
    if (stalled.has(session.id) || !wasWorking) return;
    stalled.add(session.id);
    deps.tell(session.id, stalledBody(session, since, deps.now()));
  };
  return {
    onSession(session): void {
      observe(session);
      // An ended session keeps no entry; one that works again later is a new turn, which a stall needs anyway.
      if (session.status === "ended") stalled.delete(session.id);
    },
    tracked: (): number => stalled.size + working.size,
    close: (): void => {
      stalled.clear();
      working.clear();
    },
  };
}

export function createAttentionWatch(deps: AttentionWatchDeps): AttentionWatch {
  const watches = [createWaitWatch(deps), createStallWatch(deps)];
  return {
    onSession(session): void {
      for (const watch of watches) watch.onSession(session);
    },
    tracked: (): number => watches.reduce((sum, watch) => sum + watch.tracked(), 0),
    close(): void {
      for (const watch of watches) watch.close();
    },
  };
}
