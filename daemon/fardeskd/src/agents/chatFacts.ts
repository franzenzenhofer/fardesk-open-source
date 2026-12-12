// What every agent that is only read from its session files (Codex, pi) says the same way in its chat facts.
import type { SessionStatus } from "../contract/schema.js";
import type { Capability, SessionFacts } from "./types.js";

/** What Fardesk can do with a chat it only reads: list it, read it, follow it live, and keep its own label (the name). */
export const READ_ONLY_CAPABILITIES: readonly Capability[] = ["list", "read", "live", "name"];

/** The summary line of a chat that is working and has said nothing yet. */
export const WORKING_SUMMARY = "Working...";

/** The last non-empty folder of a path ("/work/fardesk/" is "fardesk"); the path itself when it has none. */
export const folderOf = (cwd: string): string => cwd.split("/").findLast((part) => part !== "") ?? cwd;

/** The facts every chat of an agent that Fardesk can run has the same way: nothing waits for an answer here, and `owned` is whether Fardesk runs the chat (its process, its pid, whether it can be stopped). */
export function ownedFacts(owned: { pid: number | null } | null, status: SessionStatus): Pick<SessionFacts, "waitingFor" | "owned" | "canStop" | "background" | "pid" | "permissionMode" | "contextTokens" | "cacheExpiresAt" | "lastTurnAt"> {
  return {
    waitingFor: null, owned: owned !== null, canStop: owned !== null && status === "working", background: 0, pid: owned?.pid ?? null,
    permissionMode: null, contextTokens: null, cacheExpiresAt: null, lastTurnAt: null,
  };
}

/**
 * What can be done with a chat of an agent Fardesk can run: every chat is read; one Fardesk runs (`owned`) is also written
 * to and ended, interrupted while a turn runs (`working`), and answered when the agent asks the phone (`asks`); one it
 * does not run can be resumed when `resumable`.
 */
export function runnableCapabilities(chat: { owned: boolean; working: boolean; asks: boolean; resumable: boolean }): Capability[] {
  if (chat.owned) return [...READ_ONLY_CAPABILITIES, "message", ...(chat.working ? (["interrupt"] as const) : []), "end", ...(chat.asks ? (["approve", "answer"] as const) : [])];
  return chat.resumable ? [...READ_ONLY_CAPABILITIES, "resume"] : [...READ_ONLY_CAPABILITIES];
}

/** How the app answers such a chat: in its composer when Fardesk runs it, else it resumes an ended one or takes over a live one. */
export function runnableReplyMode(owned: boolean, status: SessionStatus): SessionFacts["replyMode"] {
  if (owned) return "composer";
  return status === "ended" ? "resume" : "takeover";
}
