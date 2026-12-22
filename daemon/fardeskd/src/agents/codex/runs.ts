// The Codex chats Fardesk runs itself (`codex.start`): no process lives between two turns. `start` runs one process and
// takes the chat id from it; every later message is one more process for that chat, one after the other (a message that
// arrives during a turn waits its turn). The process is `codex exec`, or `codex app-server` where `codex.appServer` is on
// for a recorded version (launch.ts): then Codex's approvals and questions reach the phone. The chat itself is read from
// Codex's own files by the source, so a daemon restart loses nothing but the turn that was running.
import type { Activity, ClosedTarget, NewSessionRequest } from "../../contract/schema.js";
import { FardeskError } from "../../core/errors.js";
import { MS_PER_SECOND } from "../../core/time.js";
import type { MessageOutcome } from "../../feed/messageOutcome.js";
import { homeByName, requireStartable } from "../adapterKit.js";
import { pollUntil, withTimeout } from "../claude/foreign/timing.js";
import type { AgentHost } from "../types.js";
import type { CodexHome } from "./codexSource.js";
import type { CodexSettings } from "./config.js";
import { CODEX_HELD_MESSAGE } from "./descriptor.js";
import type { ChatRunner, OwnedView } from "../ownedView.js";
import { programs } from "../program.js";
import type { ProgramFinder } from "../program.js";
import { appServerOffText, createNotices, launched, launchTurn, turnFailedText, viaFor } from "./launch.js";
import type { AppServerDeps, CodexTurn, Notices, TurnPlace } from "./launch.js";
import { codexProgram } from "./program.js";
import { lockedThreadIds } from "./threadIndex.js";
import { INTERRUPT_GRACE_MS } from "./turns.js";
import type { TurnExit } from "./turns.js";

const START_WAIT_MS = 60_000;
const LISTED_WAIT_MS = 15_000;
const LISTED_POLL_MS = 250;

/** The folder and home (by name) a chat lives in, for its next turn; `stale`: its row of the index cannot be read. */
export type CodexChatLookup = (sessionId: string) => { cwd: string; home: string; stale: boolean } | undefined;

const STALE_MESSAGE = "Codex's entry for this chat cannot be read, so Fardesk sends nothing to it. Update Fardesk on this computer, or answer in the terminal.";

/** `command`: the Codex program the chat's turns run, found when the chat was started or resumed. */
type Chat = TurnPlace & { id: string; turn: CodexTurn | null; queue: string[] };

export type RunsDeps = {
  host: Pick<AgentHost, "spawn" | "log" | "emit" | "sessions">;
  settings: CodexSettings;
  homes: readonly CodexHome[];
  lookup: CodexChatLookup;
  env: NodeJS.ProcessEnv;
  /** Absent or null: every turn runs through `codex exec`, as before. */
  appServer?: AppServerDeps | null;
  /** The lookup of the Codex program (`codex.binary`) at every start and resume; absent: the daemon's own (agents/program.ts). */
  programs?: Pick<ProgramFinder, "find">;
  startWaitMs?: number;
  listedWaitMs?: number;
  graceMs?: number;
};

export type CodexRuns = ChatRunner & {
  /** The chat runs through the app-server: Codex can ask the phone (approve, answer). */
  asks: (sessionId: string) => boolean;
  /** The lines Fardesk added to the chat's feed (the app-server path broke). */
  notices: (sessionId: string) => readonly Activity[];
  /** New turns run through the app-server: it is configured and did not break since the daemon started. */
  serverOn: () => boolean;
};

/**
 * What every function below works on. `serverOff`: why the app-server path broke; from then on every turn runs through
 * `codex exec`. `awaited`: turns whose start a message call waits for, so that call answers a start that fails.
 * `starting`: first turns of new chats that have no chat yet, so `close` ends them too; `closed`: no start runs again.
 */
type Runs = {
  deps: RunsDeps; chats: Map<string, Chat>; stopped: WeakSet<CodexTurn>; awaited: WeakSet<CodexTurn>; notices: Notices; serverOff: string | null;
  starting: Set<CodexTurn>; closed: boolean;
};

const heldElsewhere = (home: CodexHome, sessionId: string): boolean => lockedThreadIds(home.path).has(sessionId);

/** Codex puts the chat into its index with its first turn: a chat is only usable once the list shows it. */
async function listed({ deps }: Runs, sessionId: string): Promise<void> {
  const shown = (): true | null => {
    deps.host.sessions.refresh();
    return deps.host.sessions.find(sessionId) === undefined ? null : true;
  };
  if (await pollUntil(shown, { timeoutMs: deps.listedWaitMs ?? LISTED_WAIT_MS, pollMs: LISTED_POLL_MS }) === null) {
    throw new FardeskError("conflict", `Codex started chat ${sessionId} but it did not show up in its thread index`);
  }
}

function announce({ deps }: Runs, sessionId: string): void {
  deps.host.sessions.refresh();
  deps.host.emit.changed(sessionId);
}

const launchDeps = ({ deps, serverOff }: Runs): Parameters<typeof launchTurn>[0] =>
  ({ host: deps.host, settings: deps.settings, env: deps.env, appServer: serverOff === null ? (deps.appServer ?? null) : null });

async function stopTurn(runs: Runs, turn: CodexTurn | null): Promise<void> {
  if (turn === null) return;
  runs.stopped.add(turn);
  await turn.stop(runs.deps.graceMs ?? INTERRUPT_GRACE_MS);
}

/** Starts the next turn of a chat with this text and follows it to its end. */
function runTurn(runs: Runs, chat: Chat, text: string): CodexTurn {
  const turn = launchTurn(launchDeps(runs), chat, { sessionId: chat.id }, text);
  chat.turn = turn;
  void turn.exited.then((exit) => { onExit(runs, chat, turn, exit); });
  return turn;
}

/**
 * The app-server path broke (the server spoke something the recordings do not have, or ended mid-turn): it is turned
 * off for this runtime, never more (the daemon and the other agents go on). Every chat that used it says so in its
 * feed and goes on through `codex exec`; `sessionId` names the chat it broke in.
 */
function offServer(runs: Runs, reason: string, sessionId: string): void {
  if (runs.serverOff === null) {
    runs.serverOff = reason;
    runs.deps.host.log.warn("codex_app_server_off", { session: sessionId, problem: reason });
  }
  for (const chat of runs.chats.values()) {
    if (chat.via !== "server") continue;
    chat.via = "exec";
    runs.notices.add(chat.id, appServerOffText(reason));
    if (chat.id !== sessionId) announce(runs, chat.id);
  }
}

const failureOf = ({ code, problem }: TurnExit): string =>
  problem ?? (code instanceof Error ? code.message : code === null ? "codex was ended by a signal" : `codex exited with code ${code}`);

/** A turn that failed on its own is logged and said in the chat; a start failure a message call answers is said there only. */
function turnFailed(runs: Runs, chat: Chat, turn: CodexTurn, exit: TurnExit): void {
  runs.deps.host.log.warn("codex_turn_exited", { session: chat.id, code: String(exit.code), problem: exit.problem ?? "" });
  if (!(exit.code instanceof Error && runs.awaited.has(turn))) runs.notices.add(chat.id, turnFailedText(failureOf(exit)));
}

function onExit(runs: Runs, chat: Chat, turn: CodexTurn, exit: TurnExit): void {
  if (chat.turn === turn) chat.turn = null;
  const broken = turn.broken?.() ?? null;
  if (broken !== null && !runs.stopped.has(turn)) offServer(runs, broken, chat.id);
  else if (exit.code !== 0 && !runs.stopped.has(turn)) turnFailed(runs, chat, turn, exit);
  const next = runs.chats.get(chat.id) === chat ? chat.queue.shift() : undefined;
  if (next !== undefined) runTurn(runs, chat, next);
  announce(runs, chat.id);
}

/** No turn starts from stale evidence. Stopping and ending a chat rest on the process this daemon started itself, so they stay possible. */
function requireReadable({ deps }: Runs, sessionId: string): void {
  if (deps.lookup(sessionId)?.stale === true) throw new FardeskError("conflict", STALE_MESSAGE);
}

function ownedChat(runs: Runs, sessionId: string): Chat {
  const chat = runs.chats.get(sessionId);
  if (chat === undefined) throw new FardeskError("unsupported", CODEX_HELD_MESSAGE);
  return chat;
}

/** A start that failed; `broken`: its app-server path broke before a chat existed, so `codex exec` may still start it. */
class StartFailed extends Error {
  constructor(readonly reason: unknown, readonly broken: string | null) {
    super("the Codex start failed");
  }
}

const rethrow = (reason: unknown): never => { throw reason instanceof Error ? reason : new Error(String(reason)); };

/** The Codex program as it is found now; a Codex that is not found is refused with the places looked at, before anything starts. */
const findCodex = async ({ deps }: Runs): Promise<string> => (deps.programs ?? programs).find(codexProgram(deps.settings.binary));

/** The first turn of a new chat on one path. Throws what went wrong; `broken` holds why an app-server start broke its path. */
async function startVia(runs: Runs, request: NewSessionRequest, place: TurnPlace): Promise<string> {
  const turn = launchTurn(launchDeps(runs), place, { start: request }, request.prompt ?? "");
  runs.starting.add(turn);
  let id: string | null = null;
  try {
    const waitMs = runs.deps.startWaitMs ?? START_WAIT_MS;
    id = await withTimeout(turn.thread(), waitMs, () => new FardeskError("conflict", `Codex did not answer within ${waitMs / MS_PER_SECOND} s`));
    const chat: Chat = { ...place, id, turn, queue: [] };
    runs.chats.set(id, chat);
    void turn.exited.then((exit) => { onExit(runs, chat, turn, exit); });
    await listed(runs, id);
    return id;
  } catch (error) {
    // a chat that never started or never showed up must not stay behind as a running, unlisted process
    if (id !== null) runs.chats.delete(id);
    await stopTurn(runs, turn);
    throw new StartFailed(error, id === null ? (turn.broken?.() ?? null) : null);
  } finally {
    runs.starting.delete(turn);
  }
}

async function start(runs: Runs, request: NewSessionRequest): Promise<string> {
  requireStartable(request, "Codex");
  const home = homeByName(runs.deps.homes, request.home, "Codex");
  const place: TurnPlace = { cwd: request.cwd, home, via: viaFor(launchDeps(runs), request), command: await findCodex(runs) };
  try {
    return await startVia(runs, request, place);
  } catch (error) {
    if (!(error instanceof StartFailed)) throw error;
    // a start that `close` ended is not tried again through `codex exec`
    if (error.broken === null || runs.closed) return rethrow(error.reason);
    offServer(runs, error.broken, "");
    const id = await startVia(runs, request, { ...place, via: "exec" }).catch((again: unknown) => rethrow(again instanceof StartFailed ? again.reason : again));
    runs.notices.add(id, appServerOffText(error.broken));
    return id;
  }
}

/** A message to an idle chat is delivered once its turn's process runs: one that cannot start (folder gone) is refused with why, so it can be sent again. */
async function message(runs: Runs, sessionId: string, text: string): Promise<MessageOutcome> {
  requireReadable(runs, sessionId);
  const chat = ownedChat(runs, sessionId);
  if (chat.turn !== null) {
    chat.queue.push(text);
    return "queued";
  }
  if (heldElsewhere(chat.home, chat.id)) throw new FardeskError("unsupported", CODEX_HELD_MESSAGE);
  const turn = runTurn(runs, chat, text);
  runs.awaited.add(turn);
  announce(runs, chat.id);
  await launched(turn);
  return "delivered";
}

/** With one process per turn there is nothing to start: the chat only has to be free, and its program found, then it takes messages. */
async function resume(runs: Runs, sessionId: string): Promise<string> {
  requireReadable(runs, sessionId);
  if (runs.chats.has(sessionId)) return sessionId;
  const found = runs.deps.lookup(sessionId);
  if (found === undefined) throw new FardeskError("not_found", `no Codex session ${sessionId}`);
  const home = homeByName(runs.deps.homes, found.home, "Codex");
  if (heldElsewhere(home, sessionId)) throw new FardeskError("unsupported", CODEX_HELD_MESSAGE);
  const command = await findCodex(runs);
  // a resume that came in while this one looked for the program is the one that counts
  if (runs.chats.has(sessionId)) return sessionId;
  runs.chats.set(sessionId, { id: sessionId, cwd: found.cwd, home, via: viaFor(launchDeps(runs)), command, turn: null, queue: [] });
  announce(runs, sessionId);
  return sessionId;
}

/** Forgets the chat and its waiting messages first, so the exit of its turn starts nothing; then ends the turn. */
async function end(runs: Runs, sessionId: string): Promise<void> {
  const chat = ownedChat(runs, sessionId);
  runs.chats.delete(sessionId);
  chat.queue = [];
  await stopTurn(runs, chat.turn);
  announce(runs, sessionId);
}

function viewOf({ chats }: Runs): OwnedView {
  return {
    state(sessionId): ReturnType<OwnedView["state"]> {
      const chat = chats.get(sessionId);
      if (chat === undefined) return null;
      return chat.turn === null ? "idle" : "working";
    },
    pid: (sessionId) => chats.get(sessionId)?.turn?.pid ?? null,
  };
}

/** Codex can ask the phone in this chat: its turns run through the app-server, or a turn that does is still running (the path broke elsewhere). */
const asks = (chat: Chat | undefined): boolean => chat !== undefined && (chat.via === "server" || chat.turn?.broken !== undefined);

export function createCodexRuns(deps: RunsDeps): CodexRuns {
  const runs: Runs = { deps, chats: new Map(), stopped: new WeakSet(), awaited: new WeakSet(), notices: createNotices(), serverOff: null, starting: new Set(), closed: false };
  return {
    view: viewOf(runs),
    pids: () => new Set([...runs.chats.values()].flatMap((chat) => (chat.turn?.pid === undefined ? [] : [chat.turn.pid]))),
    asks: (sessionId) => asks(runs.chats.get(sessionId)),
    notices: (sessionId) => runs.notices.of(sessionId),
    serverOn: () => launchDeps(runs).appServer !== null,
    actions: {
      start: async (request): Promise<string> => start(runs, request),
      message: async (sessionId, text) => message(runs, sessionId, text),
      interrupt: async (sessionId): Promise<void> => { await stopTurn(runs, ownedChat(runs, sessionId).turn); },
      async end(sessionId): Promise<ClosedTarget> {
        await end(runs, sessionId);
        return "none";
      },
      resume: async (sessionId) => resume(runs, sessionId),
    },
    close: async (): Promise<void> => {
      runs.closed = true;
      // a first turn that is waiting for its chat id (up to START_WAIT_MS) has no chat yet and is ended as well
      const running = new Set([...[...runs.chats.values()].map((chat) => chat.turn), ...runs.starting]);
      runs.chats.clear();
      await Promise.all([...running].map(async (turn) => stopTurn(runs, turn)));
    },
  };
}
