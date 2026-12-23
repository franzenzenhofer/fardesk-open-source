// When a piece of the Coordinator's one long chat ends and the next one goes on (owner, 2026-12-23: "it must always be
// snappy, so at one point they need to be cut off"). The one rule for every case; what the next piece knows is handover.ts.
import type { SessionSummary } from "../contract/schema.js";
import { coldVerdict } from "../permissions/coldRule.js";
import type { ColdLimits } from "../permissions/coldRule.js";

/** "size": too large to stay fast. "pause": idle past its prompt cache, so going on would read all of it again at the full price. "elsewhere": it does not know what was said on another computer meanwhile. */
export type CutReason = "size" | "pause" | "elsewhere";

/** "quiet": nobody waits, looked at in the background. "message": the owner's next message is here. */
export type Moment = "quiet" | "message";

/** Measured on 104 answers (2026-12-23): the first sign of an answer takes 1.9 s below 50k tokens and 3.9 s above 200k. */
export type CutLimits = { quietTokens: number; messageTokens: number; quietMs: number };
export const CUT_LIMITS: CutLimits = { quietTokens: 80_000, messageTokens: 120_000, quietMs: 120_000 };

export type PieceFacts = Pick<SessionSummary, "status" | "background" | "contextTokens" | "cacheExpiresAt" | "lastTurnAt">;

/** A turn, an open question, or work it started in the background: ending the piece now would end that too. */
export const isBusy = ({ status, background }: Pick<PieceFacts, "status" | "background">): boolean => status === "working" || status === "waiting" || background > 0;

/** Whether the piece ends now, and why; null: it goes on. */
export function cutDue(facts: PieceFacts, moment: Moment, limits: { cut: CutLimits; pause: ColdLimits }, nowMs: number): CutReason | null {
  if (isBusy(facts)) return null;
  // The Coordinator's pieces are cut after a pause whether or not the owner is asked about other cold chats.
  if (typeof coldVerdict(facts, { ...limits.pause, ask: true }, nowMs) === "object") return "pause";
  return (facts.contextTokens ?? 0) >= (moment === "quiet" ? limits.cut.quietTokens : limits.cut.messageTokens) ? "size" : null;
}
