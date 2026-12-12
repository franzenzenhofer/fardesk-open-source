import type { ClaudeHomeEntry } from "../../../config/claudeHomes.js";
import type { PermissionMode } from "../../../contract/schema.js";
import type { Logger } from "../../../core/log.js";
import type { Broker } from "../../../permissions/broker.js";
import type { ProgramFinder } from "../../program.js";
import { createFlows } from "./flows.js";
import { waitForRelease, type KillTiming } from "./lock.js";
import { createOpener, DEFAULT_MODEL } from "./opener.js";
import { createOwnedSet, type OwnedSet } from "./ownedSet.js";
import { createStateFile } from "./stateFile.js";
import type { OwnedRunner } from "./types.js";

export type OwnedRunnerDeps = {
  /** `claudeBinary` of the config: a path used as it is, or a name looked up at every start (agents/program.ts). */
  claudeBinary: string;
  /** The lookup of the program; absent: the daemon's own (`programs`). A test hands in its own. */
  programs?: Pick<ProgramFinder, "find">;
  /** Read on every start: the list is replaced in place when the config is reloaded. A new session names one of these. */
  claudeHomes: readonly ClaudeHomeEntry[];
  statePath: string;
  /** The mode of sessions that have no mode of their own (new sessions without a request mode, resumes without a transcript mode). */
  permissionMode: PermissionMode;
  /** False refuses bypassPermissions for new sessions and downgrades resumed ones (config owned.allowBypass). */
  allowBypass: boolean;
  interruptTimeoutMs: number;
  /** How long /clear may take until Claude Code reports the new conversation. */
  clearTimeoutMs: number;
  /** How long /compact may take until the transcript shows the compact boundary. */
  compactTimeoutMs: number;
  /** How long Claude Code may take to confirm a change of model. */
  modelTimeoutMs: number;
  /** How long a new chat's Claude Code may take to answer its start handshake (absent: START_TIMEOUT_MS in attacher.ts). */
  startTimeoutMs?: number;
  kill: KillTiming;
  broker: Broker;
  log: Logger;
  findCwd(sessionId: string): string;
  /** The Claude home folder an existing session lives in. */
  findHome(sessionId: string): string;
  /** The mode the session's last turn ran in, from its transcript; null when unknown. */
  findMode(sessionId: string): PermissionMode | null;
};

/** Claude Code confirms first; only then the entry (and the state file) takes the new model. "default" is stored as no model. */
function modelSetter(deps: OwnedRunnerDeps, owned: OwnedSet): OwnedRunner["setModel"] {
  return async (sessionId, model) => {
    const target = model === DEFAULT_MODEL ? null : model;
    await owned.require(sessionId).session.setModel(target, deps.modelTimeoutMs);
    owned.setModel(sessionId, target);
  };
}

export function createOwnedRunner(deps: OwnedRunnerDeps): OwnedRunner {
  const owned = createOwnedSet(createStateFile(deps.statePath));
  const flows = createFlows(deps, owned, createOpener(deps, owned));
  return {
    ...flows,
    send(sessionId, text, images): void {
      owned.require(sessionId).session.push(text, images);
    },
    interrupt: async (sessionId): Promise<void> => {
      await owned.require(sessionId).session.interrupt(deps.interruptTimeoutMs);
    },
    async stop(sessionId): Promise<void> {
      const { session, home } = owned.require(sessionId);
      await session.close();
      await waitForRelease(home, sessionId, deps.kill);
    },
    clear: async (sessionId): Promise<string> => owned.require(sessionId).session.clear(deps.clearTimeoutMs),
    compact: async (sessionId): Promise<void> => owned.require(sessionId).session.compact(deps.compactTimeoutMs),
    setModel: modelSetter(deps, owned),
    isOwned: (sessionId): boolean => owned.has(sessionId),
    follow: (sessionId): string => owned.follow(sessionId),
    isBusy: (sessionId): boolean => owned.has(sessionId) && owned.require(sessionId).session.busy(),
    async close(): Promise<void> {
      owned.freeze();
      const entries = owned.entries();
      await Promise.all(entries.map(async ([, entry]) => entry.session.close()));
      await Promise.all(entries.map(async ([id, entry]) => waitForRelease(entry.home, id, deps.kill)));
    },
  };
}
