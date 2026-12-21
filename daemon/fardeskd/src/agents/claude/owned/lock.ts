import { FardeskError } from "../../../core/errors.js";
import { startedBefore } from "../foreign/processIdentity.js";
import { terminate } from "../foreign/terminate.js";
import { pollUntil } from "../foreign/timing.js";
import { readClaudeRegistry, type LiveProcess } from "../sessions/claudeRegistry.js";
import { isLiveClaudeProcess } from "../sessions/processFit.js";
import { isProcessAlive } from "../../../core/processes.js";

export type KillTiming = { timeoutMs: number; pollMs: number };

/** The processes that hold a session: the same liveness rule as the chat list, so list and takeover always agree (#445). */
export function liveHolders(claudeHome: string, sessionId: string, isGenuine: (process: LiveProcess) => boolean = isLiveClaudeProcess): LiveProcess[] {
  return readClaudeRegistry(claudeHome, undefined, isGenuine).processes.filter((process) => process.sessionId === sessionId);
}

export async function waitForRelease(claudeHome: string, sessionId: string, kill: KillTiming): Promise<void> {
  const released = await pollUntil(() => (liveHolders(claudeHome, sessionId).length === 0 ? true : null), { timeoutMs: kill.timeoutMs, pollMs: kill.pollMs });
  if (released === null) throw new FardeskError("conflict", `session ${sessionId} still has a live process`);
}

/** SIGTERM to each holder, but only while the pid is still the process its registry entry described (M13). */
export async function terminateHolders(holders: LiveProcess[], kill: KillTiming): Promise<void> {
  for (const holder of holders) {
    await terminate({ pid: holder.pid, signal: "SIGTERM", ...kill, isAlive: isProcessAlive, isGenuine: async () => startedBefore(holder.pid, holder.startedAt) });
  }
}
