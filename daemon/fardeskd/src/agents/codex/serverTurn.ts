// One turn of a Codex chat Fardesk runs through `codex app-server` (public/docs/CODEX-APP-SERVER.md): a process per
// turn, like `codex exec`, so nothing holds the chat between two turns. It opens the thread (start or resume), starts the
// turn, asks the core gate what Codex asks (approvals, questions) and ends with the turn. Anything that breaks the
// protocol ends the turn and is told apart (`broken`): the chat then goes on through `codex exec`.
import { z } from "zod";
import type { OwnedProcess, SpawnOwned } from "../../config/bind.js";
import { FardeskError } from "../../core/errors.js";
import type { Logger } from "../../core/log.js";
import type { Broker } from "../../permissions/broker.js";
import { askFor, fileChangeItemSchema } from "./approvals.js";
import type { CodexAsk, FileChange } from "./approvals.js";
import { RpcError, createRpcPeer } from "./rpc.js";
import type { RpcPeer, ServerRequest } from "./rpc.js";
import { INTERRUPT_GRACE_MS, within } from "./turns.js";
import type { RunningTurn, TurnExit } from "./turns.js";

export type ServerTurnJob = {
  command: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  prompt: string;
  /** The chat this turn goes on with; null: a new chat. */
  sessionId: string | null;
  /** null: Codex's default model. */
  model: string | null;
  sandbox: string;
};

export type ServerTurnDeps = {
  spawn: SpawnOwned;
  requests: Pick<Broker, "ask" | "cancelRequest">;
  log: Logger;
  /** How long the server may take to answer one of Fardesk's requests (initialize, thread, turn). */
  answerWaitMs?: number;
};

export type ServerTurn = RunningTurn & {
  /** Why the app-server path broke in this turn (a line that is not the protocol, a request it could not read, the process ending mid-turn), else null. */
  broken(): string | null;
};

/** The approval policy of every chat Fardesk runs this way: Codex asks when the sandbox stops something (its interactive default). */
export const APPROVAL_POLICY = "on-request";
const CLIENT_INFO = { name: "fardesk", title: "Fardesk", version: "4" };
const ANSWER_WAIT_MS = 60_000;
const FAILED = 1;

const threadAnswer = z.looseObject({ thread: z.looseObject({ id: z.string().min(1) }) });
const turnAnswer = z.looseObject({ turn: z.looseObject({ id: z.string().min(1) }) });
const completed = z.looseObject({ turn: z.looseObject({ status: z.string(), error: z.looseObject({ message: z.string() }).nullish() }) });
const errorNotice = z.looseObject({ error: z.looseObject({ message: z.string() }), willRetry: z.boolean() });
const resolvedNotice = z.looseObject({ requestId: z.union([z.number(), z.string()]) });

type Open = { requestId: string; resolved: boolean };
type Waiter = { resolve(id: string): void; reject(error: Error): void };

type State = {
  deps: ServerTurnDeps;
  job: ServerTurnJob;
  child: OwnedProcess;
  peer: RpcPeer;
  threadId: string | null;
  turnId: string | null;
  changes: Map<string, FileChange[]>;
  open: Map<ServerRequest["id"], Open>;
  waiters: Waiter[];
  problem: string | null;
  broken: string | null;
  /** Why the process could not start (a folder or program that is not there), else null. */
  startError: Error | null;
  done: boolean;
};

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function noThread(state: State): FardeskError {
  // a folder or program that is not there (config/workFolder.ts) keeps its own code, as on the codex exec path
  const code = state.startError instanceof FardeskError ? state.startError.code : "conflict";
  return new FardeskError(code, `Codex did not start a chat: ${state.broken ?? state.problem ?? "the app-server ended"}`);
}

/** Ends the turn once: what Codex still asks is withdrawn from the phone, the process is told to go. */
function end(state: State, outcome: { problem?: string; broken?: string }): void {
  if (state.done) return;
  state.done = true;
  state.problem = outcome.problem ?? state.problem;
  state.broken = outcome.broken ?? null;
  for (const entry of state.open.values()) {
    entry.resolved = true;
    if (state.threadId !== null) state.deps.requests.cancelRequest(state.threadId, entry.requestId);
  }
  state.open.clear();
  state.peer.close("the Codex turn ended");
  for (const waiter of state.waiters.splice(0)) waiter.reject(noThread(state));
  if (state.broken !== null) state.deps.log.warn("codex_app_server_broken", { session: state.threadId ?? "", problem: state.broken });
  state.child.closeInput();
  // a server that stays after its input closed is ended like a turn that does not stop
  void within(state.child.exited, INTERRUPT_GRACE_MS).then((gone) => { if (!gone) state.child.terminate(INTERRUPT_GRACE_MS); });
}

async function bounded<T>(state: State, done: Promise<T>, what: string): Promise<T> {
  const ms = state.deps.answerWaitMs ?? ANSWER_WAIT_MS;
  if (await within(done, ms)) return done;
  throw new Error(`the Codex app-server did not answer ${what} within ${ms / 1000} s`);
}

function threadParams({ job }: State): Record<string, unknown> {
  const resume = job.sessionId === null ? {} : { threadId: job.sessionId, excludeTurns: true };
  return { ...resume, cwd: job.cwd, approvalPolicy: APPROVAL_POLICY, sandbox: job.sandbox, ...(job.model === null ? {} : { model: job.model }) };
}

async function drive(state: State): Promise<void> {
  const { peer, job } = state;
  await bounded(state, peer.request("initialize", { clientInfo: CLIENT_INFO, capabilities: { experimentalApi: false, requestAttestation: false } }), "initialize");
  peer.notify("initialized");
  const method = job.sessionId === null ? "thread/start" : "thread/resume";
  const { thread } = threadAnswer.parse(await bounded(state, peer.request(method, threadParams(state)), method));
  state.threadId = thread.id;
  for (const waiter of state.waiters.splice(0)) waiter.resolve(thread.id);
  const input = [{ type: "text", text: job.prompt, text_elements: [] }];
  state.turnId = turnAnswer.parse(await bounded(state, peer.request("turn/start", { threadId: thread.id, input }), "turn/start")).turn.id;
}

/** An error answer is the turn failing (Codex said why); anything else is the protocol breaking. */
function driveFailed(state: State, error: unknown): void {
  if (state.done) return;
  if (error instanceof RpcError) end(state, { problem: error.message });
  else end(state, { broken: messageOf(error) });
}

/** The end of the turn; one Fardesk cannot read breaks the path (its shape is not the recorded one). */
function onCompleted(state: State, params: unknown): void {
  const notice = completed.safeParse(params);
  if (notice.success) {
    end(state, notice.data.turn.status === "failed" ? { problem: notice.data.turn.error?.message ?? "the Codex turn failed" } : {});
    return;
  }
  const issue = notice.error.issues[0];
  end(state, { broken: `Fardesk could not read turn/completed: ${issue === undefined ? "" : `${issue.path.join(".")} ${issue.message}`}` });
}

function onNotification(state: State, method: string, params: unknown): void {
  if (method === "item/started") {
    const item = fileChangeItemSchema.safeParse((params as { item?: unknown } | null)?.item);
    if (item.success) state.changes.set(item.data.id, item.data.changes);
  } else if (method === "serverRequest/resolved") {
    const notice = resolvedNotice.safeParse(params);
    const entry = notice.success ? state.open.get(notice.data.requestId) : undefined;
    if (entry !== undefined && state.threadId !== null) {
      entry.resolved = true;
      state.deps.requests.cancelRequest(state.threadId, entry.requestId);
    }
  } else if (method === "turn/completed") {
    onCompleted(state, params);
  } else if (method === "error") {
    const notice = errorNotice.safeParse(params);
    if (notice.success && !notice.data.willRetry) state.problem = notice.data.error.message;
  }
}

function ask(state: State, request: ServerRequest, codexAsk: CodexAsk, sessionId: string): void {
  const handle = state.deps.requests.ask({ sessionId, ...codexAsk.input, fallback: "none" });
  const entry: Open = { requestId: handle.requestId, resolved: false };
  state.open.set(request.id, entry);
  void handle.answer.then((answer) => {
    state.open.delete(request.id);
    if (!entry.resolved && !state.done) state.peer.respond(request.id, codexAsk.reply(answer));
  });
}

/** An approval or question goes to the phone; a request Fardesk does not answer is refused; one it cannot read breaks the path. */
function onRequest(state: State, request: ServerRequest): void {
  try {
    if (state.threadId === null) throw new Error(`the Codex app-server asked ${request.method} before the chat was open`);
    const codexAsk = askFor(request.method, request.params, state.changes, state.job.cwd);
    if (codexAsk === null) {
      state.deps.log.info("codex_app_server_request_refused", { session: state.threadId, method: request.method });
      state.peer.fail(request.id, `Fardesk does not answer ${request.method}`);
      return;
    }
    ask(state, request, codexAsk, state.threadId);
  } catch (error) {
    state.peer.fail(request.id, `Fardesk could not read ${request.method}`);
    end(state, { broken: `Fardesk could not read what Codex asked (${request.method}): ${messageOf(error).slice(0, 200)}` });
  }
}

function exitOf(state: State, code: number | null | Error): TurnExit {
  const problem = state.broken ?? state.problem;
  return { code: problem !== null && !(code instanceof Error) ? FAILED : code, problem };
}

/** Starts the process and the turn. A process that cannot start still answers: `exited` then holds the error. */
export function startServerTurn(deps: ServerTurnDeps, job: ServerTurnJob): ServerTurn {
  // the process writes nothing before it has read a request, so the state exists before its first line
  const holder: { state: State | null } = { state: null };
  const peer = createRpcPeer((line) => { holder.state?.child.send(line); }, {
    request: (request) => { if (holder.state !== null) onRequest(holder.state, request); },
    notification: (method, params) => { if (holder.state !== null) onNotification(holder.state, method, params); },
    protocolError: (problem) => { if (holder.state !== null) end(holder.state, { broken: problem }); },
  });
  const child = deps.spawn({ command: job.command, args: ["app-server"], env: job.env, cwd: job.cwd, onLine: (line) => { peer.onLine(line); } });
  const state: State = { deps, job, child, peer, threadId: null, turnId: null, changes: new Map(), open: new Map(), waiters: [], problem: null, broken: null, startError: null, done: false };
  holder.state = state;
  const exited = child.exited.then((code) => onExited(state, code));
  void drive(state).catch((error: unknown) => { driveFailed(state, error); });
  return serverTurnOf(state, exited);
}

/** The process ended. One that never started did not break the protocol: the turn fails with why, the path stays on. */
function onExited(state: State, code: number | null | Error): TurnExit {
  if (code instanceof Error) {
    state.startError = code;
    end(state, { problem: code.message });
  } else {
    const said = state.child.errorOutput().trim().split("\n").at(-1) ?? "";
    end(state, { broken: `the Codex app-server ended in the middle of the turn${said === "" ? "" : `: ${said}`}` });
  }
  return exitOf(state, code);
}

function serverTurnOf(state: State, exited: Promise<TurnExit>): ServerTurn {
  return {
    pid: state.child.pid,
    thread: async () => new Promise<string>((resolve, reject) => {
      if (state.threadId !== null) resolve(state.threadId);
      else if (state.done) reject(noThread(state));
      else state.waiters.push({ resolve, reject });
    }),
    exited,
    broken: () => state.broken,
    async stop(graceMs): Promise<void> {
      if (!state.done && state.threadId !== null && state.turnId !== null) void state.peer.request("turn/interrupt", { threadId: state.threadId, turnId: state.turnId }).catch(() => undefined);
      if (!(await within(exited, graceMs))) {
        end(state, {});
        state.child.terminate(graceMs);
      }
      await exited;
    },
  };
}
