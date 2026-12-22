// What exists on disk right now: live processes from the registries, transcripts from the projects.
// Automation sessions (working folder in the system temp folder, see automation.ts) are dropped here, the one entry to the store.
import { readClaudeRegistry } from "./claudeRegistry.js";
import type { LiveProcess } from "./claudeRegistry.js";
import { isAutomationProcess, isAutomationProjectDir } from "./automation.js";
import { startingProcess } from "./startingChat.js";
import type { StartingChat } from "./startingChat.js";
import type { TranscriptRef } from "./transcriptFiles.js";

/** `home`: null while Claude Code has not registered the chat yet (startingChat.ts). */
export type HomedProcess = { process: LiveProcess; home: string | null };

/** unreadable: registry files that are not valid JSON or lack a needed field, so their sessions are not listed. */
export type LiveProcesses = { byId: Map<string, HomedProcess>; unreadable: number };

/** `starting`: the chats that wait before they registered; one whose process has registered since is left out. */
export function collectProcesses(claudeHomes: readonly string[], isGenuine?: (process: LiveProcess) => boolean, starting: readonly StartingChat[] = []): LiveProcesses {
  const byId = new Map<string, HomedProcess>();
  const registered = new Set<number>();
  let unreadable = 0;
  for (const home of claudeHomes) {
    const { processes, skipped } = readClaudeRegistry(home, undefined, isGenuine);
    unreadable += skipped.invalidJson + skipped.invalidShape;
    for (const process of processes) {
      registered.add(process.pid);
      if (isAutomationProcess(process)) continue;
      const known = byId.get(process.sessionId);
      if (known === undefined || known.process.updatedAt < process.updatedAt) byId.set(process.sessionId, { process, home });
    }
  }
  for (const chat of starting) {
    const found = startingProcess(chat);
    if (!registered.has(chat.pid) && !isAutomationProcess(found.process)) byId.set(found.process.sessionId, found);
  }
  return { byId, unreadable };
}

// Every transcript of a live session, plus the newest `maxEnded` transcripts of sessions that ended (none in a temp folder).
export function collectTranscripts(
  found: readonly TranscriptRef[],
  liveIds: ReadonlySet<string>,
  maxEnded: number,
): Map<string, TranscriptRef> {
  const newestFirst = found.filter((ref) => liveIds.has(ref.sessionId) || !isAutomationProjectDir(ref.projectDir, ref.path)).sort((a, b) => b.mtimeMs - a.mtimeMs);
  const kept = new Map<string, TranscriptRef>();
  let ended = 0;
  for (const ref of newestFirst) {
    if (kept.has(ref.sessionId)) continue;
    if (!liveIds.has(ref.sessionId)) {
      if (ended >= maxEnded) continue;
      ended += 1;
    }
    kept.set(ref.sessionId, ref);
  }
  return kept;
}
