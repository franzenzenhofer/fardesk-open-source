// A peer daemon over plain HTTP on the tailnet: bearer token, every response validated with the contract schemas.
import { z } from "zod";
import {
  activityPageSchema,
  errorResponseSchema,
  folderSearchSchema,
  messageRequestSchema,
  messageResultSchema,
  actionResultSchema,
  answerRequestSchema,
  dialogAnswerRequestSchema,
  killResultSchema,
  imageResultSchema,
  labelRequestSchema,
  okResultSchema,
  permissionRequestSchema,
  sessionSummarySchema,
} from "../contract/schema.js";
import { machineLoadSchema } from "../contract/machine.js";
import type { Peer } from "../contract/schema.js";
import { MAX_ANSWER_BYTES, PEER_JSON_BYTES, readPeerJson } from "../core/boundedRead.js";
import { FardeskError } from "../core/errors.js";
import { MS_PER_MINUTE, MS_PER_SECOND } from "../core/time.js";
import type { MachineEndpoint, UpdateKeys } from "./types.js";

export const REQUEST_TIMEOUT_MS = 30 * MS_PER_SECOND;
/** A release package is tens of MB over the tailnet: its transfer gets its own, longer deadline than an ordinary call. */
export const PACKAGE_TRANSFER_TIMEOUT_MS = 10 * MS_PER_MINUTE;

/** A newer peer may add fields to its machine facts or values to their enums: only what the coordinator reads is checked, the rest is dropped (never "unreachable"). */
export const machineFactsSchema = z.object({
  name: z.string().min(1),
  version: z.string().min(1),
  displayName: z.string().min(1).optional(),
  load: machineLoadSchema.optional().catch(undefined),
  agents: z.array(z.object({ id: z.string().min(1), displayName: z.string().min(1), capabilities: z.array(z.string()) })).optional(),
});

/** A session list where an entry this daemon cannot read (a newer status or agent) is left out instead of failing the whole machine. */
const tolerantSessions = z.array(z.unknown()).transform((items) => items.flatMap((item) => {
  const parsed = sessionSummarySchema.safeParse(item);
  return parsed.success ? [parsed.data] : [];
}));

const sessionPath = (sessionId: string, action: string): string => `/v1/sessions/${encodeURIComponent(sessionId)}/${action}`;

/** body = JSON; raw = the bytes of a file with their own content type; limit = the most the answer may hold (default: a small JSON answer); timeoutMs = instead of the usual deadline. */
type Call = { method: "GET" | "POST"; path: string; body?: unknown; raw?: { mediaType: string; bytes: Uint8Array }; limit?: number; timeoutMs?: number };

/** The words of a peer's error answer; one that names its failure record (feature "failure-records") says so, for read_failure. */
const wordsOf = ({ message, failureId }: { message: string; failureId?: string | undefined }): string =>
  failureId === undefined ? message : `${message} (failure record ${failureId})`;

/** Who answered, in the words of a size error: "peer X answered with more than 1 MB". */
const answerOf = (peer: Peer): string => `peer ${peer.name}`;

export async function parseFailure(peer: Peer, response: Response): Promise<FardeskError> {
  let body: unknown;
  try {
    body = await readPeerJson(response, PEER_JSON_BYTES, answerOf(peer));
  } catch (error) {
    if (error instanceof FardeskError) return error;
    throw error;
  }
  const failure = errorResponseSchema.safeParse(body);
  const detail = failure.success ? wordsOf(failure.data.error) : `HTTP ${response.status}`;
  return new FardeskError(failure.success ? failure.data.error.code : "internal", `peer ${peer.name}: ${detail}`);
}

/** A failure record as a peer sends it: every field it has is kept, a newer peer's too; only the id is checked. */
const failureReadingSchema = z.looseObject({ id: z.string().min(1) });

/** The answer of a peer that does not know the route: its Fardesk is older than the call. */
const isNoRoute = (peer: Peer, error: unknown): boolean => error instanceof FardeskError && error.code === "not_found" && error.message.startsWith(`peer ${peer.name}: no route `);

/** One failure record of a peer (GET /v1/failures/:id). A peer older than the feature has no such route: it is asked to update. */
async function peerFailure(peer: Peer, token: string, failureId: string): Promise<z.infer<typeof failureReadingSchema>> {
  try {
    return await request(peer, token, { method: "GET", path: `/v1/failures/${encodeURIComponent(failureId)}` }, failureReadingSchema);
  } catch (error) {
    if (isNoRoute(peer, error)) {
      throw new FardeskError("unsupported", `peer ${peer.name} keeps no failure records: its Fardesk is older than the feature; update it first (update_machines)`);
    }
    throw error;
  }
}

/** Notes on a peer's record the issue it was reported in (POST /v1/failures/:id/issue). A peer older than that has no such route: it is asked to update. */
async function peerFailureIssue(peer: Peer, token: string, failureId: string, issue: string): Promise<void> {
  try {
    await request(peer, token, { method: "POST", path: `/v1/failures/${encodeURIComponent(failureId)}/issue`, body: { issue } }, okResultSchema);
  } catch (error) {
    if (isNoRoute(peer, error)) throw new FardeskError("unsupported", `peer ${peer.name} cannot note the issue on its failure record: its Fardesk is older than that; update it first (update_machines)`);
    throw error;
  }
}

/** One HTTP call to a peer: a refused connection or an error answer becomes a FardeskError that names the peer. */
export async function fetchPeer(peer: Peer, path: string, init: RequestInit, timeoutMs: number = REQUEST_TIMEOUT_MS): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${peer.url.replace(/\/+$/, "")}${path}`, { ...init, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    throw new FardeskError("internal", `peer ${peer.name} is unreachable: ${error instanceof Error ? error.message : "request failed"}`);
  }
  if (!response.ok) throw await parseFailure(peer, response);
  return response;
}

export async function request<S extends z.ZodType>(peer: Peer, token: string, call: Call, schema: S): Promise<z.infer<S>> {
  const headers = { authorization: `Bearer ${token}`, "content-type": call.raw?.mediaType ?? "application/json" };
  const body = call.raw === undefined ? (call.body === undefined ? undefined : JSON.stringify(call.body)) : call.raw.bytes;
  const response = await fetchPeer(peer, call.path, { method: call.method, headers, ...(body === undefined ? {} : { body }) }, call.timeoutMs);
  const parsed = schema.safeParse(await readPeerJson(response, call.limit ?? PEER_JSON_BYTES, answerOf(peer)));
  if (!parsed.success) throw new FardeskError("internal", `peer ${peer.name} answered ${call.path} with an unexpected body`);
  return parsed.data;
}

/** The chat image calls: the picture goes up as raw bytes with its own content type. */
function labelCalls(peer: Peer, token: string): Pick<MachineEndpoint, "setImage" | "clearImage" | "label" | "hide"> {
  const post = async (sessionId: string, action: string, body?: unknown): Promise<void> => {
    await request(peer, token, { method: "POST", path: sessionPath(sessionId, action), ...(body === undefined ? {} : { body }) }, okResultSchema);
  };
  return {
    setImage: async (sessionId, { image, by }) => (await request(peer, token, { method: "POST", path: sessionPath(sessionId, `image?by=${by}`), raw: image }, imageResultSchema)).image,
    clearImage: async (sessionId, by) => post(sessionId, `image/clear?by=${by}`),
    label: async (sessionId, labelRequest) => post(sessionId, "label", labelRequestSchema.parse(labelRequest)),
    hide: async (sessionId) => post(sessionId, "hide"),
  };
}

type Caller = <S extends z.ZodType>(spec: Call, schema: S) => Promise<z.infer<S>>;

/** The calls that answer what a session waits for: a permission request, a question, a Claude Code dialog. */
function answerCalls(call: Caller, sessionPath: (sessionId: string, action: string) => string): Pick<MachineEndpoint, "decide" | "answer" | "answerDialog"> {
  const post = async (sessionId: string, action: string, requestId: string, body: unknown): Promise<void> => {
    await call({ method: "POST", path: sessionPath(sessionId, `${action}/${encodeURIComponent(requestId)}`), body }, okResultSchema);
  };
  return {
    decide: async (sessionId, requestId, decision, message) =>
      post(sessionId, "permission", requestId, permissionRequestSchema.parse(message === undefined ? { decision } : { decision, message })),
    answer: async (sessionId, requestId, option) => post(sessionId, "answer", requestId, answerRequestSchema.parse({ option })),
    answerDialog: async (sessionId, requestId, answer) => post(sessionId, "dialog", requestId, dialogAnswerRequestSchema.parse({ answer })),
  };
}

export function createSessionEndpoint(peer: Peer, token: string): Omit<MachineEndpoint, UpdateKeys> {
  const call = async <S extends z.ZodType>(spec: Call, schema: S): Promise<z.infer<S>> => request(peer, token, spec, schema);
  return {
    ...labelCalls(peer, token),
    sessions: async () => call({ method: "GET", path: "/v1/sessions", limit: MAX_ANSWER_BYTES }, tolerantSessions),
    allSessions: async () => call({ method: "GET", path: "/v1/sessions?scope=all", limit: MAX_ANSWER_BYTES }, tolerantSessions),
    activity: async (sessionId, limit) => call({ method: "GET", path: `${sessionPath(sessionId, "activity")}?limit=${limit}`, limit: MAX_ANSWER_BYTES }, activityPageSchema),
    async message(sessionId, text): Promise<void> {
      await call({ method: "POST", path: sessionPath(sessionId, "message"), body: messageRequestSchema.parse({ text }) }, messageResultSchema);
    },
    folders: async (query, limit) => call({ method: "GET", path: `/v1/folders/search?q=${encodeURIComponent(query)}&limit=${limit}`, limit: MAX_ANSWER_BYTES }, folderSearchSchema),
    spawn: async (body) => (await call({ method: "POST", path: "/v1/sessions/new", body }, actionResultSchema)).sessionId,
    async stop(sessionId): Promise<void> {
      await call({ method: "POST", path: sessionPath(sessionId, "stop") }, okResultSchema);
    },
    ...answerCalls(call, sessionPath),
    resume: async (sessionId) => (await call({ method: "POST", path: sessionPath(sessionId, "resume") }, actionResultSchema)).sessionId,
    clear: async (sessionId) => (await call({ method: "POST", path: sessionPath(sessionId, "clear") }, actionResultSchema)).sessionId,
    compact: async (sessionId) => (await call({ method: "POST", path: sessionPath(sessionId, "compact") }, actionResultSchema)).sessionId,
    takeover: async (sessionId) => (await call({ method: "POST", path: sessionPath(sessionId, "takeover") }, actionResultSchema)).sessionId,
    kill: async (sessionId) => (await call({ method: "POST", path: sessionPath(sessionId, "kill"), body: { closeTab: false } }, killResultSchema)).closed,
    failure: async (failureId) => peerFailure(peer, token, failureId),
    noteFailureIssue: async (failureId, issue) => peerFailureIssue(peer, token, failureId, issue),
  };
}
