// The JSON-RPC of `codex app-server` over one process's stdin and stdout (public/docs/CODEX-APP-SERVER.md): one JSON
// object per line, no "jsonrpc" member. A line that is no such object is a protocol error; the owner of the peer
// decides what that costs (for a turn: the app-server path of that chat).
import { z } from "zod";

/** A request the server sends and waits for: an approval or a question. */
export type ServerRequest = { id: number | string; method: string; params: unknown };

/** The server answered a request with an error (an unknown thread, a refused turn). */
export class RpcError extends Error {}

const idSchema = z.union([z.number(), z.string()]);
// zod 4 needs `.optional()` for a member that may be missing, also when its schema allows undefined
const requestSchema = z.object({ id: idSchema, method: z.string(), params: z.unknown().optional() });
const notificationSchema = z.object({ id: z.undefined().optional(), method: z.string(), params: z.unknown().optional() });
const answerSchema = z.object({ id: idSchema, method: z.undefined().optional(), result: z.unknown().optional(), error: z.object({ message: z.string() }).optional() });

type Message =
  | ({ kind: "request" } & ServerRequest)
  | { kind: "notification"; method: string; params: unknown }
  | { kind: "answer"; id: ServerRequest["id"]; result: unknown; error: string | null };

export type RpcHandlers = {
  request(request: ServerRequest): void;
  notification(method: string, params: unknown): void;
  /** A line that breaks the protocol: not JSON, or not one of its four message shapes. */
  protocolError(problem: string): void;
};

export type RpcPeer = {
  /** Resolves with the result; rejects with `RpcError` on an error answer, or with the reason the peer closed. */
  request(method: string, params: unknown): Promise<unknown>;
  notify(method: string): void;
  respond(id: ServerRequest["id"], result: unknown): void;
  fail(id: ServerRequest["id"], message: string): void;
  onLine(line: string): void;
  /** Every request still waiting for its answer is rejected with this reason. */
  close(reason: string): void;
};

/** JSON-RPC's own code for a method the receiver does not implement. */
const METHOD_NOT_FOUND = -32601;
const SHOWN_CHARS = 200;

type Waiting = { resolve(result: unknown): void; reject(error: Error): void };

function classify(value: unknown): Message | null {
  const request = requestSchema.safeParse(value);
  if (request.success) return { kind: "request", id: request.data.id, method: request.data.method, params: request.data.params };
  const notification = notificationSchema.safeParse(value);
  if (notification.success) return { kind: "notification", method: notification.data.method, params: notification.data.params };
  const answer = answerSchema.safeParse(value);
  const isAnswer = answer.success && typeof value === "object" && value !== null && ("result" in value || "error" in value);
  return isAnswer ? { kind: "answer", id: answer.data.id, result: answer.data.result, error: answer.data.error?.message ?? null } : null;
}

function parse(line: string): Message | null {
  try {
    return classify(JSON.parse(line));
  } catch {
    return null;
  }
}

function settle(handlers: RpcHandlers, waiting: Map<number | string, Waiting>, message: Extract<Message, { kind: "answer" }>): void {
  const waiter = waiting.get(message.id);
  if (waiter === undefined) {
    handlers.protocolError(`the Codex app-server answered request ${String(message.id)}, which was never asked`);
    return;
  }
  waiting.delete(message.id);
  if (message.error === null) waiter.resolve(message.result);
  else waiter.reject(new RpcError(message.error));
}

/** Hands a request or notification to its handler. It runs inside the process's stdout handler, where a throw would end the daemon: it becomes a protocol error. */
function hand(handlers: RpcHandlers, message: Exclude<Message, { kind: "answer" }>): void {
  try {
    if (message.kind === "request") handlers.request({ id: message.id, method: message.method, params: message.params });
    else handlers.notification(message.method, message.params);
  } catch (error) {
    handlers.protocolError(`Fardesk could not handle ${message.method} from the Codex app-server: ${(error instanceof Error ? error.message : String(error)).slice(0, SHOWN_CHARS)}`);
  }
}

function dispatch(handlers: RpcHandlers, waiting: Map<number | string, Waiting>, line: string): void {
  const message = parse(line);
  if (message === null) handlers.protocolError(`the Codex app-server wrote a line that is not its protocol: ${line.slice(0, SHOWN_CHARS)}`);
  else if (message.kind === "answer") settle(handlers, waiting, message);
  else hand(handlers, message);
}

/** `write` sends one line; `handlers` get what the server sends that is not an answer. */
export function createRpcPeer(write: (line: string) => void, handlers: RpcHandlers): RpcPeer {
  const waiting = new Map<number | string, Waiting>();
  let nextId = 1;
  let closed: string | null = null;
  const send = (message: object): void => { if (closed === null) write(JSON.stringify(message)); };
  return {
    request: async (method, params) => new Promise((resolve, reject) => {
      if (closed !== null) { reject(new Error(closed)); return; }
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      send({ id, method, params });
    }),
    notify: (method): void => { send({ method }); },
    respond: (id, result): void => { send({ id, result }); },
    fail: (id, message): void => { send({ id, error: { code: METHOD_NOT_FOUND, message } }); },
    onLine: (line): void => { dispatch(handlers, waiting, line); },
    close(reason): void {
      closed ??= reason;
      for (const waiter of waiting.values()) waiter.reject(new Error(reason));
      waiting.clear();
    },
  };
}
