// What every agent that is only read from its session files (Codex, pi) says the same way in its chat facts.
import type { SessionStatus } from "../contract/schema.js";
import type { Capability, SessionFacts } from "./types.js";

/** What Fardesk can do with a chat it only reads: list it, read it, follow it live, and keep its own label (the name). */
export const READ_ONLY_CAPABILITIES: readonly Capability[] = ["list", "read", "live", "name"];

/** The summary line of a chat that is working and has said nothing yet. */
export const WORKING_SUMMARY = "Working...";

/** The last non-empty folder of a path ("/work/fardesk/" is "fardesk"); the path itself when it has none. */
export const folderOf = (cwd: string): string => cwd.split("/").findLast((part) => part !== "") ?? cwd;

/** The facts every chat of an agent that Fardesk can run has the same way: nothing waits for an answer here, and  is whether Fardesk runs the chat (its process, its pid, whether it can be stopped). */
export function ownedFacts(owned: { pid: number | null } | null, status: SessionStatus): Pick<SessionFacts, "waitingFor" | "owned" | "canStop" | "background" | "pid" | "permissionMode" | "contextTokens" | "cacheExpiresAt" | "lastTurnAt"> {
  return {
    waitingFor: null, owned: owned !== null, canStop: owned !== null && status === "working", background: 0, pid: owned?.pid ?? null,
    permissionMode: null, contextTokens: null, cacheExpiresAt: null, lastTurnAt: null,
  };
}
