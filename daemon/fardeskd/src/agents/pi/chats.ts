// The pi processes this adapter owns: one per chat, kept in a map by session id. A process is asked who it is when it
// starts, follows its own events (working or idle) and is dropped when it exits.
import { COMMAND_TIMEOUT_MS } from "../../config/bind.js";
import { FardeskError } from "../../core/errors.js";
import { programs } from "../program.js";
import type { ProgramFinder } from "../program.js";
import type { AgentHost } from "../types.js";
import type { PiConfig } from "./config.js";
import { PI_READ_ONLY_MESSAGE } from "./descriptor.js";
import { startFailure } from "./ended.js";
import { asStr } from "./json.js";
import { piProgram } from "./program.js";
import type { Rec } from "./json.js";
import { startRpcClient } from "./rpcClient.js";
import type { RpcClient } from "./rpcClient.js";

/** How long a closed pi may take to end by itself before it is told to (SIGTERM), and then killed. */
export const END_GRACE_MS = 5000;

export type Chat = { id: string; client: RpcClient; state: "working" | "idle" };

export type ChatDeps = {
  host: Pick<AgentHost, "spawn" | "log" | "emit">;
  config: PiConfig;
  /** The lookup of the pi program (`agents.pi.binary`) at every start; absent: the daemon's own (agents/program.ts). */
  programs?: Pick<ProgramFinder, "find">;
  env: NodeJS.ProcessEnv;
  requestTimeoutMs?: number;
  graceMs?: number;
};

export type ChatSet = {
  /** Starts pi with these flags in this folder, asks it who it is and keeps it; a pi that does not say is ended again. */
  open(args: string[], cwd: string): Promise<{ chat: Chat; file: string | null }>;
  /** The chat Fardesk runs under this id; a chat started in a terminal (or an unknown one) is read only. */
  owned(sessionId: string): Chat;
  has(sessionId: string): boolean;
  find(sessionId: string): Chat | undefined;
  /** The set still keeps this chat: running, or its pi ended on its own and it was not ended since. */
  holds(chat: Chat): boolean;
  /** Closes the chat's stdin; pi that is still there after the grace time is terminated. Resolves when the process is gone. */
  end(sessionId: string): Promise<void>;
  all(): readonly Chat[];
  /** Ends every chat and every pi that is still starting (not yet in the set); resolves when all are gone. */
  close(): Promise<void>;
};

function onEvent(deps: ChatDeps, chat: Chat, event: Rec): void {
  const type = asStr(event["type"]);
  const next = type === "agent_start" ? "working" : type === "agent_settled" ? "idle" : chat.state;
  if (next === chat.state) return;
  chat.state = next;
  deps.host.emit.changed(chat.id);
}

/**
 * The chats of this set. `gone`: chats whose pi ended without being asked to (a crash, killed from outside). They are no
 * longer running, but a message, interrupt or end for them still reaches their client, which answers why pi ended
 * (#217) instead of calling the chat read only. Ending or opening the chat again forgets it.
 */
type Chats = { live: Map<string, Chat>; gone: Map<string, Chat>; ending: WeakSet<Chat>; starting: Set<RpcClient> };

function onExit(deps: ChatDeps, chats: Chats, chat: Chat, result: number | null | Error): void {
  if (chats.live.get(chat.id) === chat) {
    chats.live.delete(chat.id);
    if (!chats.ending.has(chat)) chats.gone.set(chat.id, chat);
  }
  if (result !== 0) deps.host.log.warn("pi_rpc_exited", { session: chat.id, result: String(result) });
  deps.host.emit.changed(chat.id);
}

async function open(deps: ChatDeps, chats: Chats, args: string[], cwd: string): Promise<{ chat: Chat; file: string | null }> {
  const pending: { chat: Chat | null } = { chat: null };
  // a pi that is not found is refused with the places looked at, before anything starts
  const command = await (deps.programs ?? programs).find(piProgram(deps.config.binary));
  const client = startRpcClient(deps.host.spawn, {
    command, args, env: deps.env, cwd, timeoutMs: deps.requestTimeoutMs ?? COMMAND_TIMEOUT_MS,
    onEvent: (event) => { if (pending.chat !== null) onEvent(deps, pending.chat, event); },
  });
  // a pi that has not answered get_state yet (up to the request timeout) is not in the set, but `close` ends it too
  chats.starting.add(client);
  try {
    const state = await client.request({ type: "get_state" });
    const id = asStr(state["sessionId"]);
    if (id === null) throw new FardeskError("conflict", "pi did not name its session");
    const chat: Chat = { id, client, state: state["isStreaming"] === true ? "working" : "idle" };
    pending.chat = chat;
    chats.gone.delete(id);
    chats.live.set(id, chat);
    void client.exited.then((result) => { onExit(deps, chats, chat, result); });
    return { chat, file: asStr(state["sessionFile"]) };
  } catch (error) {
    client.terminate(0);
    throw startFailure(error, deps.host.log, cwd);
  } finally {
    chats.starting.delete(client);
  }
}

/** Closes the process's stdin; one that is still there after the grace time is terminated. Resolves when it is gone. */
async function endClient(client: RpcClient, grace: number): Promise<void> {
  client.closeInput();
  const timer = setTimeout(() => { client.terminate(grace); }, grace);
  await client.exited;
  clearTimeout(timer);
}

export function createChatSet(deps: ChatDeps): ChatSet {
  const chats: Chats = { live: new Map(), gone: new Map(), ending: new WeakSet(), starting: new Set() };
  const grace = deps.graceMs ?? END_GRACE_MS;
  const owned = (sessionId: string): Chat => {
    const chat = chats.live.get(sessionId) ?? chats.gone.get(sessionId);
    if (chat === undefined) throw new FardeskError("unsupported", PI_READ_ONLY_MESSAGE);
    return chat;
  };
  const endChat = async (chat: Chat): Promise<void> => {
    chats.ending.add(chat);
    chats.gone.delete(chat.id);
    await endClient(chat.client, grace);
  };
  return {
    open: async (args, cwd) => open(deps, chats, args, cwd),
    owned,
    has: (sessionId) => chats.live.has(sessionId),
    find: (sessionId) => chats.live.get(sessionId),
    holds: (chat) => chats.live.get(chat.id) === chat || chats.gone.get(chat.id) === chat,
    end: async (sessionId) => endChat(owned(sessionId)),
    all: () => [...chats.live.values()],
    // by the chat, not its id: a chat that ended between the listing and its end does not fail the whole close
    close: async (): Promise<void> => {
      await Promise.all([...[...chats.live.values()].map(endChat), ...[...chats.starting].map(async (client) => endClient(client, grace))]);
    },
  };
}
