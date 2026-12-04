import { randomUUID } from "node:crypto";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { firstMessage } from "../service/newChat.js";
import { homePaths, type ClaudeHomeEntry } from "../../../config/claudeHomes.js";
import type { NewSessionRequest } from "../../../contract/schema.js";
import { forEachLimited } from "../../../core/limited.js";
import { findTranscripts } from "../sessions/transcriptFiles.js";
import { createAttacher } from "./attacher.js";
import { forkInHome } from "./forkInHome.js";
import type { Attacher, ResumeTarget } from "./attacher.js";
import { startHome } from "./homes.js";
import { startMode } from "./mode.js";
import { liveHolders, terminateHolders } from "./lock.js";
import type { Opener } from "./opener.js";
import type { OwnedSet } from "./ownedSet.js";
import type { OwnedRunnerDeps } from "./runner.js";
import type { OwnedRunner, SessionExtras } from "./types.js";

/**
 * Owned sessions a daemon start brings back at the same time. Each one starts a Claude Code process with its MCP
 * servers; all of them at once (nine after an update) put the machine into a swap storm with a load above 500.
 */
const RESTORE_AT_ONCE = 2;

export type Flows = Pick<OwnedRunner, "start" | "resume" | "takeover" | "fork" | "restore">;

/** Session id to the configured home its transcript lives in: a stored path is never trusted. */
const configuredHomeOf = (homes: readonly ClaudeHomeEntry[]): Map<string, string> =>
  new Map(homePaths(homes).flatMap((home) => findTranscripts(home).map((ref): [string, string] => [ref.sessionId, home])));

const newSessionExtra = (request: NewSessionRequest, extras: SessionExtras): Options => ({
  ...(request.worktree ? { extraArgs: { worktree: null } } : {}),
  ...extras,
});

/** Where to resume `sessionId`: the Claude home the store sees it in. */
const resumeTarget = (deps: OwnedRunnerDeps, sessionId: string, cwd: string): ResumeTarget => ({
  sessionId,
  cwd,
  model: null,
  home: deps.findHome(sessionId),
});

/**
 * The id a start runs under. A new chat gets a fixed id, so it is known before its first message. A start that continues a
 * conversation (`extras.resume`, the coordinator) keeps that conversation's id and gets no `sessionId`: Claude Code refuses
 * `--session-id` next to `--resume` without `--fork-session` and exits at once, which ended the coordinator (4.16.0).
 */
export function startIdentity(request: NewSessionRequest, extras: SessionExtras): { extra: Options; knownId: string } {
  const base = newSessionExtra(request, extras);
  if (extras.resume !== undefined) return { extra: base, knownId: extras.resume };
  const sessionId = request.sessionId ?? randomUUID();
  return { extra: { ...base, sessionId }, knownId: sessionId };
}

/** A new chat, or a conversation continued with extras (see startIdentity). */
async function startNew(deps: OwnedRunnerDeps, open: Opener, track: Attacher["track"], { request, extras }: { request: NewSessionRequest; extras: SessionExtras }): Promise<string> {
  const home = startHome(deps.claudeHomes, request.home).path;
  const { extra, knownId } = startIdentity(request, extras);
  const session = await open({ cwd: request.cwd, home, model: request.model, permissionMode: startMode(deps, request.permissionMode), extra, knownId });
  const text = firstMessage(request);
  if (text !== null) session.push(text);
  return track(session, { cwd: request.cwd, model: request.model, home });
}

export function createFlows(deps: OwnedRunnerDeps, owned: OwnedSet, open: Opener): Flows {
  const { track, attach, restoreEntry } = createAttacher(deps, owned, open);
  const resume = async (sessionId: string): Promise<string> =>
    owned.has(sessionId) ? sessionId : attach(resumeTarget(deps, sessionId, deps.findCwd(sessionId)));
  return {
    resume,
    start: async (request: NewSessionRequest, extras: SessionExtras = {}): Promise<string> => startNew(deps, open, track, { request, extras }),
    async takeover(sessionId): Promise<string> {
      if (owned.has(sessionId)) return sessionId;
      await terminateHolders(liveHolders(deps.findHome(sessionId), sessionId), deps.kill);
      return resume(sessionId);
    },
    async fork(sessionId): Promise<string> {
      const source = resumeTarget(deps, sessionId, deps.findCwd(sessionId));
      const copy = await forkInHome(sessionId, source.cwd, source.home);
      return attach({ ...source, sessionId: copy }, sessionId);
    },
    async restore(): Promise<void> {
      const entries = owned.persisted();
      const homeOf = configuredHomeOf(deps.claudeHomes);
      // A write during the restore (a finished resume, a chat the owner starts meanwhile) keeps the entries not back yet.
      owned.beginRestore(entries);
      await forEachLimited(entries, RESTORE_AT_ONCE, async (entry) => {
        await restoreEntry(entry, homeOf);
        owned.settleRestore(entry.sessionId);
      });
      owned.persist();
    },
  };
}
