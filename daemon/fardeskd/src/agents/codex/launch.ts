// Which process carries a turn of a chat Fardesk runs: `codex exec` (Codex cannot ask anything) or, with
// `codex.appServer` on and a recorded Codex version, `codex app-server` (approvals and questions go to the phone). Both
// are one process per turn, so the runner treats them the same; a chat whose app-server path broke goes on through exec.
import type { NewSessionRequest } from "../../contract/schema.js";
import type { Activity } from "../../contract/schema.js";
import { FardeskError } from "../../core/errors.js";
import { keepNewest } from "../../core/keepNewest.js";
import type { Broker } from "../../permissions/broker.js";
import type { AgentHost } from "../types.js";
import { resumeArgs, startArgs } from "./args.js";
import type { CodexHome } from "./codexSource.js";
import type { CodexSettings } from "./config.js";
import { startServerTurn } from "./serverTurn.js";
import { startTurn } from "./turns.js";
import type { RunningTurn } from "./turns.js";

export type Via = "server" | "exec";

/** A turn of either kind; only an app-server turn can break its path. */
export type CodexTurn = RunningTurn & { broken?(): string | null };

/** What the app-server path needs beyond `codex exec`: the core gate, where Codex's requests go. */
export type AppServerDeps = { requests: Pick<Broker, "ask" | "cancelRequest">; answerWaitMs?: number };

export type LaunchDeps = {
  host: Pick<AgentHost, "spawn" | "log">;
  settings: CodexSettings;
  env: NodeJS.ProcessEnv;
  /** null: every turn runs through `codex exec`. */
  appServer: AppServerDeps | null;
};

/** `command`: the absolute path of the Codex program, found when the chat was started or resumed (agents/program.ts). */
export type TurnPlace = { cwd: string; home: CodexHome; via: Via; command: string };

const DEFAULT_MODEL = "default";

/** The path a new or resumed chat takes: the app-server where it is on, except for a worktree (`thread/start` has none). */
export function viaFor(deps: Pick<LaunchDeps, "appServer">, request?: Pick<NewSessionRequest, "worktree">): Via {
  return deps.appServer !== null && request?.worktree !== true ? "server" : "exec";
}

/** `what`: the request of a new chat, or the id of the chat this turn goes on with. */
export function launchTurn(deps: LaunchDeps, place: TurnPlace, what: { start: NewSessionRequest } | { sessionId: string }, prompt: string): CodexTurn {
  const env = { ...deps.env, CODEX_HOME: place.home.path };
  const { appServer } = deps;
  if (place.via === "server" && appServer !== null) {
    const model = "start" in what && what.start.model !== null && what.start.model !== DEFAULT_MODEL ? what.start.model : null;
    const sessionId = "sessionId" in what ? what.sessionId : null;
    const job = { command: place.command, cwd: place.cwd, env, prompt, sessionId, model, sandbox: deps.settings.sandbox };
    return startServerTurn({ spawn: deps.host.spawn, requests: appServer.requests, log: deps.host.log, ...(appServer.answerWaitMs === undefined ? {} : { answerWaitMs: appServer.answerWaitMs }) }, job);
  }
  const args = "start" in what ? startArgs(what.start, deps.settings) : resumeArgs(what.sessionId, deps.settings);
  return startTurn(deps.host.spawn, { command: place.command, args, cwd: place.cwd, env, prompt });
}

/**
 * Resolves once the turn's process runs; rejects with why it could not start. A process that cannot start has no pid
 * (Node knows at once) and `exited` holds the error: the folder or the program that is not there keeps its own code.
 */
export async function launched(turn: CodexTurn): Promise<void> {
  if (turn.pid !== undefined) return;
  const { code } = await turn.exited;
  if (code instanceof FardeskError) throw code;
  throw new FardeskError("conflict", `Codex could not start the turn: ${code instanceof Error ? code.message : `it ended with code ${String(code)}`}`);
}

/** The line a chat shows for a turn that failed on its own (not stopped, not a broken app-server): the message was not answered. */
export const turnFailedText = (problem: string): string =>
  `Codex did not answer the last message (${problem}). It can be sent again.`;

/** The feature `/v1/machine` names while chats Fardesk runs through the app-server can be answered from the phone. */
export const CODEX_APPROVALS_FEATURE = "codex-approvals";

/** The one plain line a chat shows when the app-server path broke: it is off for every Codex chat of this daemon until it restarts. */
export const appServerOffText = (reason: string): string =>
  `Approvals from the phone are off for Codex chats on this computer until Fardesk restarts (${reason}). This chat goes on through codex exec, which cannot ask; a message Codex did not answer can be sent again.`;

/** Lines Fardesk adds to a chat's feed (the path of a chat changed), kept while the daemon runs. */
export type Notices = { add(sessionId: string, text: string): void; of(sessionId: string): readonly Activity[] };

/** A chat keeps its newest lines only; a path change or a failed turn is told once per turn, so this is many turns. */
export const MAX_NOTICE_CHATS = 500;
export const MAX_NOTICES_PER_CHAT = 50;

/** Nothing tells this daemon that a Codex chat is gone for good, so the chats are bounded: the one told longest ago goes first. */
export function createNotices(now: () => Date = () => new Date()): Notices {
  const rows = new Map<string, Activity[]>();
  let counter = 0;
  return {
    add(sessionId, text): void {
      counter += 1;
      const lines = [...(rows.get(sessionId) ?? []), { id: `codex-notice-${counter}`, ts: now().toISOString(), kind: "system" as const, text }];
      // Set anew so the chat counts as the newest one.
      rows.delete(sessionId);
      rows.set(sessionId, lines.slice(-MAX_NOTICES_PER_CHAT));
      keepNewest(rows, MAX_NOTICE_CHATS);
    },
    of: (sessionId) => rows.get(sessionId) ?? [],
  };
}
