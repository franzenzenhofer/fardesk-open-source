// The Codex chats Fardesk runs itself (`codex.start`): no process lives between two turns. `start` runs one process and
// takes the chat id from it; every later message is one more process for that chat, one after the other (a message that
// arrives during a turn waits its turn). The process is `codex exec`, or `codex app-server` where `codex.appServer` is on
// for a recorded version (launch.ts): then Codex's approvals and questions reach the phone. The chat itself is read from
// Codex's own files by the source, so a daemon restart loses nothing but the turn that was running.
import { setTimeout as sleep } from "node:timers/promises";
import type { Activity, ClosedTarget, NewSessionRequest } from "../../contract/schema.js";
import { FardeskError } from "../../core/errors.js";
import type { MessageOutcome } from "../../feed/messageOutcome.js";
import type { AgentHost } from "../types.js";
import type { CodexHome } from "./codexSource.js";
import type { CodexSettings } from "./config.js";
import { CODEX_HELD_MESSAGE } from "./descriptor.js";
import type { ChatRunner, OwnedView } from "../ownedView.js";
import { programs } from "../program.js";
import type { ProgramFinder } from "../program.js";
import { appServerOffText, createNotices, launchTurn, viaFor } from "./launch.js";
import type { AppServerDeps, CodexTurn, Notices, TurnPlace } from "./launch.js";
import { codexProgram } from "./program.js";
import { lockedThreadIds } from "./threadIndex.js";
import { INTERRUPT_GRACE_MS } from "./turns.js";
import type { TurnExit } from "./turns.js";

const START_WAIT_MS = 60_000;
const LISTED_WAIT_MS = 15_000;
const LISTED_POLL_MS = 250;

/** The folder and home (by name) a chat lives in, for its next turn. */
export type ChatLookup = (sessionId: string) => { cwd: string; home: string } | undefined;

/** `command`: the Codex program the chat's turns run, found when the chat was started or resumed. */
type Chat = TurnPlace & { id: string; turn: CodexTurn | null; queue: string[] };

export type RunsDeps = {
  host: Pick<AgentHost, "spawn" | "log" | "emit" | "sessions">;
  settings: CodexSettings;
  homes: readonly CodexHome[];
  lookup: ChatLookup;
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

/** What every function below works on. `serverOff`: why the app-server path broke; from then on every turn runs through `codex exec`. */
type Runs = { deps: RunsDeps; chats: Map<string, Chat>; stopped: WeakSet<CodexTurn>; notices: Notices; serverOff: string | null };

function homeFor(homes: readonly CodexHome[], name: string | undefined): CodexHome {
  const home = name === undefined ? homes[0] : homes.find((candidate) => candidate.name === name);
  if (home === undefined) throw new FardeskError("invalid_request", `unknown Codex home "${name ?? ""}": this machine has ${homes.map((candidate) => `"${candidate.name}"`).join(", ")}`);
  return home;
}

const heldElsewhere = (home: CodexHome, sessionId: string): boolean => lockedThreadIds(home.path).has(sessionId);

/** Resolves with `done`, or rejects when it takes longer than `ms`. */
async function bounded<T>(done: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => { reject(new FardeskError("conflict", `${what} did not answer within ${ms / 1000} s`)); }, ms); });
  try {
    return await Promise.race([done, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Codex puts the chat into its index with its first turn: a chat is only usable once the list shows it. */
async function listed({ deps }: Runs, sessionId: string): Promise<void> {
  const deadline = Date.now() + (deps.listedWaitMs ?? LISTED_WAIT_MS);
  for (;;) {
    deps.host.sessions.refresh();
    if (deps.host.sessions.find(sessionId) !== undefined) return;
    if (Date.now() > deadline) throw new FardeskError("conflict", `Codex started chat ${sessionId} but it did not show up in its thread index`);
    await sleep(LISTED_POLL_MS);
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
function runTurn(runs: Runs, chat: Chat, text: string): void {
  const turn = launchTurn(launchDeps(runs), chat, { sessionId: chat.id }, text);
  chat.turn = turn;
  void turn.exited.then((exit) => { onExit(runs, chat, turn, exit); });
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

function onExit(runs: Runs, chat: Chat, turn: CodexTurn, exit: TurnExit): void {
  if (chat.turn === turn) chat.turn = null;
  const broken = turn.broken?.() ?? null;
  if (broken !== null && !runs.stopped.has(turn)) offServer(runs, broken, chat.id);
  else if (exit.code !== 0 && !runs.stopped.has(turn)) runs.deps.host.log.warn("codex_turn_exited", { session: chat.id, code: String(exit.code), problem: exit.problem ?? "" });
  const next = runs.chats.get(chat.id) === chat ? chat.queue.shift() : undefined;
  if (next !== undefined) runTurn(runs, chat, next);
  announce(runs, chat.id);
}

function ownedChat({ chats }: Runs, sessionId: string): Chat {
  const chat = chats.get(sessionId);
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
  let id: string | null = null;
  try {
    id = await bounded(turn.thread(), runs.deps.startWaitMs ?? START_WAIT_MS, "Codex");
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
  }
}

async function start(runs: Runs, request: NewSessionRequest): Promise<string> {
  if (request.terminal === true) throw new FardeskError("unsupported", "Codex chats are started by Fardesk, not in a terminal window");
  if ((request.prompt ?? "").trim() === "") throw new FardeskError("invalid_request", "a Codex chat starts with its first message: write one");
  const home = homeFor(runs.deps.homes, request.home);
  const place: TurnPlace = { cwd: request.cwd, home, via: viaFor(launchDeps(runs), request), command: await findCodex(runs) };
  try {
    return await startVia(runs, request, place);
  } catch (error) {
    if (!(error instanceof StartFailed)) throw error;
    if (error.broken === null) return rethrow(error.reason);
    offServer(runs, error.broken, "");
    const id = await startVia(runs, request, { ...place, via: "exec" }).catch((again: unknown) => rethrow(again instanceof StartFailed ? again.reason : again));
    runs.notices.add(id, appServerOffText(error.broken));
    return id;
  }
}

function message(runs: Runs, sessionId: string, text: string): MessageOutcome {
  const chat = ownedChat(runs, sessionId);
  if (chat.turn !== null) {
    chat.queue.push(text);
    return "queued";
  }
  if (heldElsewhere(chat.home, chat.id)) throw new FardeskError("unsupported", CODEX_HELD_MESSAGE);
  runTurn(runs, chat, text);
  announce(runs, chat.id);
  return "delivered";
}

/** With one process per turn there is nothing to start: the chat only has to be free, and its program found, then it takes messages. */
async function resume(runs: Runs, sessionId: string): Promise<string> {
  if (runs.chats.has(sessionId)) return sessionId;
  const found = runs.deps.lookup(sessionId);
  if (found === undefined) throw new FardeskError("not_found", `no Codex session ${sessionId}`);
  const home = homeFor(runs.deps.homes, found.home);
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
  const runs: Runs = { deps, chats: new Map(), stopped: new WeakSet(), notices: createNotices(), serverOff: null };
  const settle = <T>(action: () => T): Promise<T> => new Promise((resolve) => { resolve(action()); });
  return {
    view: viewOf(runs),
    pids: () => new Set([...runs.chats.values()].flatMap((chat) => (chat.turn?.pid === undefined ? [] : [chat.turn.pid]))),
    asks: (sessionId) => asks(runs.chats.get(sessionId)),
    notices: (sessionId) => runs.notices.of(sessionId),
    serverOn: () => launchDeps(runs).appServer !== null,
    actions: {
      start: async (request): Promise<string> => start(runs, request),
      message: async (sessionId, text) => settle(() => message(runs, sessionId, text)),
      interrupt: async (sessionId): Promise<void> => { await stopTurn(runs, ownedChat(runs, sessionId).turn); },
      async end(sessionId): Promise<ClosedTarget> {
        await end(runs, sessionId);
        return "none";
      },
      resume: async (sessionId) => resume(runs, sessionId),
    },
    close: async (): Promise<void> => {
      const running = [...runs.chats.values()].map((chat) => chat.turn);
      runs.chats.clear();
      await Promise.all(running.map(async (turn) => stopTurn(runs, turn)));
    },
  };
}
