// Fardesk's own cold-cache rule (#237). A chat idle past its prompt cache is read again in full, at the full price, by
// the next message. Claude Code asks about that itself only above a share of the account's five-hour limit that a
// subscription with a large limit never reaches, so the daemon asks the owner before it sends such a message.
import type { SessionSummary } from "../contract/schema.js";
import type { Config } from "../config/config.js";

export type ColdLimits = Config["coldResume"];
export type ColdFacts = Pick<SessionSummary, "contextTokens" | "cacheExpiresAt" | "lastTurnAt">;
/** What the owner is told: since when the chat is idle (ms epoch) and how much the next message reads again. */
export type Cold = { inactiveSince: number; contextTokens: number };
/** "warm": send as is. "small": the cache is gone, but the chat is under the size limit, so it is sent without asking. */
export type ColdVerdict = "warm" | "small" | Cold;

const MINUTE_MS = 60_000;

/**
 * Cold = the cache of the last turn has expired, the last turn is at least `afterMinutes` old, and the chat holds at least
 * `minTokens`. Unknown facts and a chat just compacted (no cache time) are warm: there is nothing to warn about.
 */
export function coldVerdict(facts: ColdFacts, limits: ColdLimits, nowMs: number): ColdVerdict {
  const { contextTokens, cacheExpiresAt, lastTurnAt } = facts;
  if (!limits.ask || contextTokens === null || cacheExpiresAt === null || lastTurnAt === null) return "warm";
  const inactiveSince = Date.parse(lastTurnAt);
  if (nowMs < Date.parse(cacheExpiresAt) || nowMs < inactiveSince + limits.afterMinutes * MINUTE_MS) return "warm";
  return contextTokens < limits.minTokens ? "small" : { inactiveSince, contextTokens };
}

/** The idle time in words: "45 min", "3 h", "2 d". */
export function idleWords(inactiveSince: number, nowMs: number): string {
  const minutes = Math.max(1, Math.round((nowMs - inactiveSince) / MINUTE_MS));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} d`;
}

/** The size in words: "950", "150k", "1.2M". */
export function tokenWords(tokens: number): string {
  if (tokens < 1000) return String(tokens);
  if (tokens < 1_000_000) return `${Math.round(tokens / 1000)}k`;
  return `${(tokens / 1_000_000).toFixed(1)}M`;
}
