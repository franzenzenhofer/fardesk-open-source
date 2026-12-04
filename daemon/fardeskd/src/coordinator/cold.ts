// The Coordinator after a long pause (#237). Its own conversation is the chat resumed most often after days, and it holds
// little worth reading again: what it knows lives in the daemon (sessions, machines) and its tools read that afresh. Resuming
// a cold one re-reads every old tool result at the full price, and /compact would read it all once as well. So a cold
// Coordinator conversation is not resumed: the prompt starts a new one, and its first line says why.
import type { Config } from "../config/config.js";
import type { SessionSummary } from "../contract/schema.js";
import { coldVerdict, idleWords, tokenWords } from "../permissions/coldRule.js";

/** The line on top of the first prompt of the new conversation (the owner reads it in the chat); null: continue the old one. */
export function coldStartNote(config: Pick<Config, "coldResume">, newest: SessionSummary | undefined, nowMs: number): string | null {
  if (newest === undefined || newest.status === "working" || newest.status === "waiting") return null;
  const verdict = coldVerdict(newest, config.coldResume, nowMs);
  if (typeof verdict === "string") return null;
  return `(Fardesk started a new Coordinator conversation: the last one was idle for ${idleWords(verdict.inactiveSince, nowMs)} and holds ${tokenWords(verdict.contextTokens)} tokens, so it was not read again.)`;
}

/** The prompt as the new conversation gets it: the note, an empty line, the prompt. */
export const withNote = (note: string | null, prompt: string): string => (note === null ? prompt : `${note}\n\n${prompt}`);
