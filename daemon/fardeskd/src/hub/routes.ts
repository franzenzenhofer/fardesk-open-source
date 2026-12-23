// GET /v1/hub and /m/<machine>/...: the local app for this machine and for /v1/auth/*, cache or forward for a peer.
import type { Context } from "hono";
import { MAX_ATTACHMENT_BYTES } from "../attachments/store.js";
import { MAX_IMAGE_BYTES } from "../service/imageStore.js";
import { MAX_UPDATE_PACKAGE_BYTES } from "../update/updater.js";
import { MACHINE_UPDATE_PATH } from "../update/lifeline.js";
import { MASTER_DEVICE_ID } from "../auth/deviceRegistry.js";
import { ACTING_DEVICE_HEADER } from "../server/context.js";
import { MAX_JSON_BYTES, readBoundedBody } from "../server/boundedBody.js";
import { errorBody } from "../server/errorBody.js";
import { FardeskError } from "../core/errors.js";
import type { Logger } from "../core/log.js";
import type { App, AppEnv } from "../server/context.js";
import { answerLimitFor, readBoundedAnswer } from "./boundedAnswer.js";
import { serveFromCache } from "./cached.js";
import { watchForward } from "./forwardLog.js";
import { DEVICES_PATH } from "./devices.js";
import { assertForwardable } from "./forwardRules.js";
import { ATTACHMENT_UPLOAD_SEGMENT, forwardTimeoutMs, IMAGE_SEGMENT, isSessionRoute } from "./transferRoutes.js";
import { decodeMachine, knownPeer, requireOnline, requireReachable } from "./guard.js";
import { HUB_QUEUE_HEADER } from "../contract/hubMessages.js";
import { keep, keepable } from "./keepMessage.js";
import { isNoAnswer } from "./presence.js";
import type { HubWiring } from "./hub.js";
import { RENAME_PATH, checkMachineRename, rememberRenamed } from "./renameCheck.js";
import type { PeerMonitor } from "./monitor.js";
import type { HeldMessage } from "./heldMessages.js";

// Logout is about the caller's session with the hub itself (the peer token belongs to the hub, not to the
// phone); the other /v1/auth/* routes (devices, revoke) are about the machine that is addressed.
const HUB_OWN_AUTH = new Set(["/v1/auth/logout"]);
// The acting-device header is the hub's to set: a caller's own copy never reaches a member. The ask to keep a message is
// the hub's to read.
const DROPPED_HEADERS = new Set(["authorization", "host", "content-length", "connection", "transfer-encoding", "accept-encoding", ACTING_DEVICE_HEADER, HUB_QUEUE_HEADER]);
const BAD_GATEWAY = 502;
const READS = new Set(["GET", "HEAD"]);

/** `receivedAt`: the request is here whole; from then on the caller counts its own timeout. */
type Target = { name: string; path: string; search: string; body: Uint8Array<ArrayBuffer> | undefined; receivedAt: number };
type Ctx = Context<AppEnv>;

function parseTarget(url: URL): Omit<Target, "body" | "receivedAt"> {
  const [, , raw = "", ...rest] = url.pathname.split("/");
  return { name: decodeMachine(raw), path: `/${rest.join("/")}`, search: url.search };
}

async function bodyOf(c: Ctx, path: string): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if (c.req.method === "GET" || c.req.method === "HEAD") return undefined;
  const attachment = c.req.method === "POST" && isSessionRoute(path, ATTACHMENT_UPLOAD_SEGMENT);
  const image = c.req.method === "POST" && isSessionRoute(path, IMAGE_SEGMENT);
  const update = c.req.method === "POST" && path === MACHINE_UPDATE_PATH;
  const limit = update ? MAX_UPDATE_PACKAGE_BYTES : attachment ? MAX_ATTACHMENT_BYTES : image ? MAX_IMAGE_BYTES : MAX_JSON_BYTES;
  return readBoundedBody(c.req.raw, limit, attachment || image || update);
}

async function local(app: App, c: Ctx, target: Target): Promise<Response> {
  const request = new Request(`${new URL(c.req.url).origin}${target.path}${target.search}`, {
    method: c.req.method,
    headers: c.req.raw.headers,
    ...(target.body === undefined ? {} : { body: target.body }),
  });
  return app.fetch(request, c.env);
}

/** The caller's headers for the member, plus the acting device when a paired device (not the master token) made the request. */
function forwardHeaders(c: Ctx): Record<string, string> {
  const headers: Record<string, string> = {};
  c.req.raw.headers.forEach((value, key) => { if (!DROPPED_HEADERS.has(key)) headers[key] = value; });
  const caller = c.get("deviceId");
  if (caller !== MASTER_DEVICE_ID) headers[ACTING_DEVICE_HEADER] = caller;
  return headers;
}

async function forward(peer: PeerMonitor, c: Ctx, target: Target): Promise<Response> {
  const timeoutMs = forwardTimeoutMs(target.path, Date.now() - target.receivedAt);
  const response = await peer.call({ method: c.req.method, path: `${target.path}${target.search}`, headers: forwardHeaders(c), body: target.body, timeoutMs });
  const limit = answerLimitFor(target.path);
  const answer = await readBoundedAnswer(response, limit);
  if (answer === null) return c.json(errorBody("internal", `${peer.name} answered with more than ${limit / 1_000_000} MB`), BAD_GATEWAY);
  const contentType = response.headers.get("content-type");
  return new Response(answer, { status: response.status, headers: contentType === null ? {} : { "content-type": contentType } });
}

type Handler = HubWiring & { app: App; log: Logger };

/** The forward itself is watched: when it fails, the hub logs why, how big the body was and how long it all took. */
async function watched(handler: Handler, c: Ctx, peer: PeerMonitor, target: Target & { startedAt: number }): Promise<Response> {
  const request = { peer: peer.name, method: c.req.method, path: target.path, bytes: target.body?.byteLength ?? null, startedAt: target.startedAt };
  const watch = watchForward(handler.log, request);
  try {
    const answer = await forward(peer, c, target);
    watch.answered(answer.status);
    return answer;
  } catch (error) {
    watch.failed(error);
    throw error;
  }
}

/** The forward; one that got no answer at all (the member went away meanwhile) is kept when the app asked for it. */
async function watchedOrKept(handler: Handler, c: Ctx, peer: PeerMonitor, target: Target & { startedAt: number; kept: HeldMessage | null }): Promise<Response> {
  try {
    return await watched(handler, c, peer, target);
  } catch (error) {
    if (target.kept === null || !isNoAnswer(error)) throw error;
    return keep(c, handler.hub, peer, target.kept);
  }
}

/**
 * Away is only kept when the member really does not answer: the flag is as old as the last probe, so a member the probe
 * counted away is asked once more first (#263), the same fresh look every owner action gets.
 */
async function answersNow(peer: PeerMonitor): Promise<boolean> {
  return peer.status().online || (await peer.recheck()).online;
}

async function viaPeer(handler: Handler, c: Ctx, target: Target & { startedAt: number }): Promise<Response> {
  const { app, hub, config } = handler;
  assertForwardable(c.get("deviceId"), target.path);
  const peer = knownPeer(hub, target.name);
  // The hub's own registration hands the device to every member through the fan-out, the addressed one too (kept for it
  // while it is away): a second, direct forward would register it there twice (DHP-15).
  if (c.req.method === "POST" && target.path === DEVICES_PATH) return local(app, c, target);
  // Feature "hub-message-queue": a message the app asked the hub to keep waits on the hub while the member is away, and
  // behind one that already waits for the same chat (the order holds).
  const kept = keepable(c, target.path, target.body, forwardHeaders(c));
  if (kept !== null && (hub.held.waits(peer.name, kept.sessionId) || !(await answersNow(peer)))) return keep(c, hub, peer, kept);
  // A read is answered from the last probe; an owner action asks a peer that probe counted away once more first.
  if (READS.has(c.req.method)) requireOnline(peer);
  else await requireReachable(peer);
  const search = new URL(c.req.url).searchParams;
  if (c.req.method === "GET") {
    const cached = await serveFromCache(peer, target.path, search, config.activityPageLimit);
    if (cached !== null) return cached;
  }
  const answer = await watchedOrKept(handler, c, peer, { ...target, kept });
  return c.req.method === "POST" && target.path === RENAME_PATH ? rememberRenamed(peer, answer) : answer;
}

async function handle(handler: Handler, c: Ctx): Promise<Response> {
  const startedAt = Date.now();
  const route = parseTarget(new URL(c.req.url));
  const body = await bodyOf(c, route.path);
  const target = { ...route, body, startedAt, receivedAt: Date.now() };
  if (c.req.method === "POST" && target.path === RENAME_PATH) checkMachineRename(handler.hub, target.name, target.body);
  if (target.name === handler.config.name || HUB_OWN_AUTH.has(target.path)) return local(handler.app, c, target);
  return viaPeer(handler, c, target);
}

/** `current`: the hub at this moment; null on a computer that is none, and on a stand-in that does not stand in now (`standsBy`). */
export type HubNow = { current: () => HubWiring | null; standsBy: () => boolean };

export function registerHubRoutes(app: App, { current, standsBy }: HubNow, log: Logger): void {
  const onHub = (work: (c: Ctx, wiring: HubWiring) => Response | Promise<Response>) => async (c: Ctx): Promise<Response> => {
    const wiring = current();
    return wiring === null ? c.notFound() : work(c, wiring);
  };
  app.get("/v1/hub", onHub((c, { hub }) => c.json(hub.state())));
  // Feature "hub-message-queue": what became of the messages this device asked the hub to keep (contract/hubMessages.ts).
  app.get("/v1/hub/messages", onHub((c, { hub }) => c.json({ messages: hub.held.outcomes(c.get("deviceId")) })));
  app.all("/m/:machine/*", async (c) => {
    const wiring = current();
    if (wiring !== null) return handle({ ...wiring, app, log }, c);
    // The hub is back and the phone does not know it yet: nothing was done, so the phone keeps its message and asks the hub.
    if (standsBy()) throw new FardeskError("machine_offline", "the hub is back: this computer no longer stands in for it");
    return c.notFound();
  });
}
