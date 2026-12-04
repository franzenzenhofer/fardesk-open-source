// A new Claude chat opens at once (owner, 2026-11-25, feature "start-empty"): the chat is created with or without its
// first message, under the id the app picked, and the start answers only once the list shows it, so the app can open
// the normal chat screen right away and the list never misses the chat.
import { randomUUID } from "node:crypto";
import type { NewSessionRequest } from "../../../contract/schema.js";
import { FardeskError } from "../../../core/errors.js";
import type { AgentSessions } from "../../types.js";
import { pollUntil } from "../foreign/timing.js";

/** How long Claude Code may take to register a new chat (its process file) before the start counts as failed. */
export const LISTED_WAIT_MS = 20_000;
const LISTED_POLL_MS = 200;

/** The first message to send, or null when the chat starts empty and waits for it. */
export function firstMessage(request: Pick<NewSessionRequest, "prompt">): string | null {
  const text = request.prompt ?? "";
  return text.trim() === "" ? null : text;
}

/** The id for the new chat: the app's pick (refused when a chat with that id exists), else a fresh one. */
export function newChatId(sessions: Pick<AgentSessions, "find">, request: Pick<NewSessionRequest, "sessionId">): string {
  const wanted = request.sessionId;
  if (wanted === undefined) return randomUUID();
  if (sessions.find(wanted) !== undefined) throw new FardeskError("conflict", `a chat with the id ${wanted} exists already`);
  return wanted;
}

/** `alive`: false once the process that should register is gone, so the wait fails at once instead of at the deadline. */
export type ListedWait = { sessions: Pick<AgentSessions, "find" | "poll">; waitMs?: number; pollMs?: number; alive?: () => boolean };

/**
 * Resolves once the store lists `sessionId`; `failure` says what the user sees when Claude Code never registered it, as
 * a `conflict`: a reason in words the app shows, not "internal" (#217).
 */
export async function waitUntilListed(sessionId: string, wait: ListedWait, failure: string): Promise<void> {
  const listed = await pollUntil(() => {
    wait.sessions.poll();
    if (wait.sessions.find(sessionId) !== undefined) return true;
    if (wait.alive?.() === false) throw new FardeskError("conflict", failure);
    return null;
  }, { timeoutMs: wait.waitMs ?? LISTED_WAIT_MS, pollMs: wait.pollMs ?? LISTED_POLL_MS });
  if (listed === null) throw new FardeskError("conflict", failure);
}
