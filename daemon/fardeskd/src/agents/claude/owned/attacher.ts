import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { FardeskError } from "../../../core/errors.js";
import { withTimeout } from "../foreign/timing.js";
import { resumeMode } from "./mode.js";
import { liveHolders } from "./lock.js";
import type { Opener } from "./opener.js";
import type { OwnedSet } from "./ownedSet.js";
import type { OwnedRunnerDeps } from "./runner.js";
import type { RunningSession } from "./session.js";
import type { OwnedEntry } from "./stateFile.js";

const TERMINAL_CONFLICT = "session is running in a terminal: take over instead";

/** An existing session to resume: its folder, model and the Claude home its transcript lives in. */
export type ResumeTarget = { sessionId: string; cwd: string; model: string | null; home: string };

export type Attacher = {
  /** Registers a freshly opened session under the id Claude Code reported. */
  track: (session: RunningSession, target: Omit<ResumeTarget, "sessionId">) => Promise<string>;
  /** Resumes an existing session unless a live process holds it, in the last mode of `modeSource` (default: the session itself). */
  attach: (target: ResumeTarget, modeSource?: string) => Promise<string>;
  /** Resumes one persisted entry or drops it with a warning. `homeOf`: session id to the configured home holding its transcript (read once per restore). */
  restoreEntry: (entry: OwnedEntry, homeOf: ReadonlyMap<string, string>) => Promise<void>;
};

/**
 * Far above a normal start (seconds, also with MCP servers), but bounded: a claude that never answers its handshake
 * (a hung MCP server, a login prompt) would hold the request and run on unowned, outside `owned.close()` (#314).
 */
export const START_TIMEOUT_MS = 60_000;

/** The session's id once Claude Code answered; past the deadline the process is ended and the start fails. */
async function readyWithin(session: RunningSession, timeoutMs: number): Promise<string> {
  try {
    return await withTimeout(session.ready, timeoutMs, () => new FardeskError("internal", `claude did not answer its start within ${String(timeoutMs)} ms`));
  } catch (error) {
    await session.close();
    throw error;
  }
}

const trackIn = (owned: OwnedSet, timeoutMs: number): Attacher["track"] => async (session, { cwd, model, home }) => {
  const id = await readyWithin(session, timeoutMs);
  try {
    owned.add(id, { session, cwd, model, home });
  } catch (error) {
    await session.close();
    throw error;
  }
  return id;
};

/**
 * `owned.has` turns true only once Claude Code answered, which can take a while: a second resume, takeover or compact
 * of the same id in that time gets the first one's promise instead of starting a second claude on the transcript.
 */
function onceInFlight(owned: OwnedSet, attachNow: Attacher["attach"]): Attacher["attach"] {
  const inFlight = new Map<string, Promise<string>>();
  return async (target, modeSource = target.sessionId) => {
    if (owned.has(target.sessionId)) return target.sessionId;
    const running = inFlight.get(target.sessionId);
    if (running !== undefined) return running;
    const attaching = attachNow(target, modeSource).finally(() => { inFlight.delete(target.sessionId); });
    inFlight.set(target.sessionId, attaching);
    return attaching;
  };
}

async function restoreOne(deps: OwnedRunnerDeps, attach: Attacher["attach"], entry: OwnedEntry, homeOf: ReadonlyMap<string, string>): Promise<void> {
  const home = homeOf.get(entry.sessionId);
  if (home === undefined) {
    deps.log.warn("dropping owned session: transcript is gone", { sessionId: entry.sessionId });
    return;
  }
  await attach({ ...entry, home }).catch((error: unknown) => {
    deps.log.warn("dropping owned session: cannot resume", { sessionId: entry.sessionId, reason: String(error) });
  });
}

export function createAttacher(deps: OwnedRunnerDeps, owned: OwnedSet, open: Opener): Attacher {
  const track = trackIn(owned, deps.startTimeoutMs ?? START_TIMEOUT_MS);
  const attachNow: Attacher["attach"] = async (target, modeSource = target.sessionId) => {
    const { sessionId, cwd, model, home } = target;
    if (liveHolders(home, sessionId).length > 0) throw new FardeskError("conflict", TERMINAL_CONFLICT);
    const extra: Options = { resume: sessionId };
    const permissionMode = resumeMode(deps, deps.findMode(modeSource));
    return track(await open({ cwd, home, model, permissionMode, extra, knownId: sessionId }), { cwd, model, home });
  };
  const attach = onceInFlight(owned, attachNow);
  return { track, attach, restoreEntry: async (entry, homeOf) => restoreOne(deps, attach, entry, homeOf) };
}
