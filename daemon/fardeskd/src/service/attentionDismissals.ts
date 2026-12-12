// Which waits at the computer the owner dismissed from the phone (#260, feature "dismiss-attention"): per chat the
// attention id of the one wait it was dismissed for. Strict JSON state file, same helper as the other state files.
// Bounded, and pruned on every refresh of the list: a dismissal whose wait is over (the chat waits for something else,
// for nothing, or is gone) is forgotten, so a new wait of the same chat always shows.
import { z } from "zod";
import type { SessionSummary } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import { readJsonState, writeJsonState } from "../core/jsonState.js";

/** `attentionId` when it names the chat's wait at the computer right now; `conflict` in plain words otherwise. */
export function currentWaitOf(session: Pick<SessionSummary, "id" | "attentionId">, attentionId: string): string {
  if (session.attentionId === undefined) throw new FardeskError("conflict", `chat ${session.id} does not wait at the computer: there is nothing to dismiss`);
  if (session.attentionId !== attentionId) throw new FardeskError("conflict", `that wait of chat ${session.id} is over: the chat waits anew, look at it again`);
  return attentionId;
}

/** More chats than ever wait at once on one machine: the oldest dismissal goes first. */
export const MAX_DISMISSALS = 200;

const fileSchema = z.strictObject({
  dismissed: z.array(z.strictObject({ sessionId: z.string().min(1), attentionId: z.string().min(1) })),
});

export type AttentionDismissals = {
  isDismissed(sessionId: string, attentionId: string): boolean;
  dismiss(sessionId: string, attentionId: string): void;
  /**
   * Keeps only the dismissals whose wait goes on: `current` gives each listed chat's attention id now (undefined: none).
   * A chat in `present` that is missing from `current` exists but could not be read this time: its dismissal stays.
   */
  keepCurrent(current: ReadonlyMap<string, string | undefined>, present: ReadonlySet<string>): void;
};

export function createAttentionDismissals(path: string): AttentionDismissals {
  // Insertion order is age: the first entry is the oldest.
  let byChat = new Map(readJsonState(path, fileSchema, "attention dismissals", { dismissed: [] }).dismissed.map((entry) => [entry.sessionId, entry.attentionId]));
  const save = (next: Map<string, string>): void => {
    writeJsonState(path, { dismissed: [...next].map(([sessionId, attentionId]) => ({ sessionId, attentionId })) });
    byChat = next;
  };
  return {
    isDismissed: (sessionId, attentionId): boolean => byChat.get(sessionId) === attentionId,
    dismiss(sessionId, attentionId): void {
      if (byChat.get(sessionId) === attentionId) return;
      const next = new Map(byChat);
      next.delete(sessionId);
      next.set(sessionId, attentionId);
      while (next.size > MAX_DISMISSALS) next.delete(next.keys().next().value ?? "");
      save(next);
    },
    keepCurrent(current, present): void {
      const goesOn = (sessionId: string, attentionId: string): boolean => (current.has(sessionId) ? current.get(sessionId) === attentionId : present.has(sessionId));
      const next = new Map([...byChat].filter(([sessionId, attentionId]) => goesOn(sessionId, attentionId)));
      if (next.size !== byChat.size) save(next);
    },
  };
}
