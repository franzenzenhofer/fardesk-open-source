// The pi chats Fardesk starts itself (`agents.pi.rpc`): one `pi --mode rpc` process per chat, owned by this adapter.
// start, message, interrupt, end and resume are commands on its stdin (docs of pi: rpc-commands.md). A pi chat started in a
// terminal has no such route and stays read only (SPIKES, pi sessions). Every process goes through the daemon's one place
// for starting processes (`host.spawn`).
import { existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { FardeskError } from "../../core/errors.js";
import type { ClosedTarget, NewSessionRequest } from "../../contract/schema.js";
import type { MessageOutcome } from "../../feed/messageOutcome.js";
import type { AgentHost } from "../types.js";
import { createChatSet } from "./chats.js";
import type { ChatDeps, ChatSet } from "./chats.js";
import type { PiHome } from "./config.js";
import { asStartError } from "./ended.js";
import type { ChatRunner } from "../ownedView.js";

const FILE_WAIT_MS = 10_000;
const FILE_POLL_MS = 50;

/** Where an ended chat's file is and which folder it ran in, for resuming it. */
export type ChatLookup = (sessionId: string) => { file: string; cwd: string } | undefined;

export type PiRpc = ChatRunner;

export type RpcDeps = ChatDeps & {
  host: Pick<AgentHost, "spawn" | "log" | "emit" | "sessions">;
  homes: readonly PiHome[];
  lookup: ChatLookup;
  fileWaitMs?: number;
};

/** The pi flags of a new chat: the home's session folder (so the chat is listed like every other) and the model, when one was named. */
export function startArgs(request: NewSessionRequest, home: PiHome): string[] {
  const model = request.model === null || request.model === "default" ? [] : ["--model", request.model];
  return ["--mode", "rpc", "--session-dir", home.sessionsDir, ...model];
}

function homeFor(homes: readonly PiHome[], name: string | undefined): PiHome {
  const home = name === undefined ? homes[0] : homes.find((candidate) => candidate.name === name);
  if (home === undefined) throw new FardeskError("invalid_request", `unknown pi home "${name ?? ""}": this machine has ${homes.map((candidate) => `"${candidate.name}"`).join(", ")}`);
  return home;
}

/** pi writes the chat file with the first message: a chat is only listed once it exists. */
async function waitForFile(path: string | null, waitMs: number): Promise<void> {
  const deadline = Date.now() + waitMs;
  while (path !== null && !existsSync(path)) {
    if (Date.now() > deadline) throw new FardeskError("conflict", "pi did not write the chat file for the first message");
    await sleep(FILE_POLL_MS);
  }
}

async function start(deps: RpcDeps, chats: ChatSet, request: NewSessionRequest): Promise<string> {
  if (request.terminal === true) throw new FardeskError("unsupported", "pi chats are started by Fardesk, not in a terminal window");
  if ((request.prompt ?? "").trim() === "") throw new FardeskError("invalid_request", "a pi chat starts with its first message: write one");
  const { chat, file } = await chats.open(startArgs(request, homeFor(deps.homes, request.home)), request.cwd);
  try {
    await chat.client.request({ type: "prompt", message: request.prompt });
    await waitForFile(file, deps.fileWaitMs ?? FILE_WAIT_MS);
  } catch (error) {
    // a chat that never got its first message must not stay behind as a registered, unlisted process
    if (chats.find(chat.id) === chat) await chats.end(chat.id);
    throw asStartError(error);
  }
  deps.host.sessions.refresh();
  return chat.id;
}

async function resume(deps: RpcDeps, chats: ChatSet, sessionId: string): Promise<string> {
  if (chats.has(sessionId)) return sessionId;
  const found = deps.lookup(sessionId);
  if (found === undefined) throw new FardeskError("not_found", `no pi session ${sessionId}`);
  const { chat } = await chats.open(["--mode", "rpc", "--session", found.file], found.cwd);
  if (chat.id !== sessionId) {
    await chats.end(chat.id);
    throw new FardeskError("conflict", `pi opened ${chat.id} instead of ${sessionId}`);
  }
  deps.host.sessions.refresh();
  return sessionId;
}

/** Single-flight per session id: a second resume while the first runs waits for it instead of opening a second process. */
function singleFlightResume(deps: RpcDeps, chats: ChatSet): (sessionId: string) => Promise<string> {
  const resuming = new Map<string, Promise<string>>();
  return async (sessionId) => {
    const running = resuming.get(sessionId);
    if (running !== undefined) return running;
    const flight = resume(deps, chats, sessionId).finally(() => { resuming.delete(sessionId); });
    resuming.set(sessionId, flight);
    return flight;
  };
}

export function createPiRpc(deps: RpcDeps): PiRpc {
  const chats = createChatSet(deps);
  const resumeOnce = singleFlightResume(deps, chats);
  return {
    view: { state: (sessionId) => chats.find(sessionId)?.state ?? null, pid: (sessionId) => chats.find(sessionId)?.client.pid ?? null },
    pids: () => new Set(chats.all().map((chat) => chat.client.pid).filter((pid): pid is number => pid !== undefined)),
    actions: {
      start: async (request) => start(deps, chats, request),
      async message(sessionId, text): Promise<MessageOutcome> {
        const chat = chats.owned(sessionId);
        const queued = chat.state === "working";
        await chat.client.request({ type: "prompt", message: text, ...(queued ? { streamingBehavior: "followUp" } : {}) });
        return queued ? "queued" : "delivered";
      },
      interrupt: async (sessionId): Promise<void> => { await chats.owned(sessionId).client.request({ type: "abort" }); },
      async end(sessionId): Promise<ClosedTarget> {
        await chats.end(sessionId);
        deps.host.sessions.refresh();
        return "none";
      },
      resume: resumeOnce,
    },
    close: async (): Promise<void> => { await Promise.all(chats.all().map(async (chat) => chats.end(chat.id))); },
  };
}
