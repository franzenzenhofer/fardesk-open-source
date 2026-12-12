// Answers GET /v1/machine, /v1/sessions and the newest activity page of a session from the hub's cache.
import { MAX_ANSWER_BYTES, readPeerText } from "../core/boundedRead.js";
import { parseJsonOrNull } from "../core/json.js";
import { PEER_REQUEST_TIMEOUT_MS } from "../core/time.js";
import type { PeerMonitor } from "./monitor.js";
import { MAX_CACHED_ROWS } from "./cache.js";
import { peerActivityPageSchema } from "./tolerantPeer.js";
import type { PeerActivityPage } from "./tolerantPeer.js";

const ACTIVITY_PATH = /^\/v1\/sessions\/([^/]+)\/activity$/;

export type PageLimits = { default: number; max: number };

const json = (body: unknown): Response => Response.json(body);

function requestedLimit(search: URLSearchParams, limits: PageLimits): number | null {
  for (const key of search.keys()) if (key !== "limit") return null;
  const raw = search.get("limit");
  if (raw === null) return limits.default;
  const limit = Number(raw);
  return Number.isInteger(limit) && limit > 0 ? Math.min(limit, limits.max) : null;
}

/** The peer's answer, byte for byte: what the hub cannot cache or understand goes to the client as it is (VERSIONING.md). */
function raw(response: Response, text: string): Response {
  const contentType = response.headers.get("content-type");
  return new Response(text, { status: response.status, headers: contentType === null ? {} : { "content-type": contentType } });
}

type Fetched = { response: Response; text: string; answer: Response };

/** One activity page from the peer: its answer as the client would get it, plus the text for the cache to read. */
async function fetchActivity(peer: PeerMonitor, sessionId: string, limit: number): Promise<Fetched> {
  const response = await peer.call({ method: "GET", path: `/v1/sessions/${sessionId}/activity?limit=${limit}`, timeoutMs: PEER_REQUEST_TIMEOUT_MS });
  const text = await readPeerText(response, MAX_ANSWER_BYTES, peer.name);
  return { response, text, answer: raw(response, text) };
}

async function activityFromPeer(peer: PeerMonitor, sessionId: string, limit: number): Promise<Response> {
  const key = decodeURIComponent(sessionId);
  const fetchLimit = Math.min(limit, MAX_CACHED_ROWS);
  const seen: { answer: Response | null } = { answer: null };
  const fetchFirst = async (): Promise<PeerActivityPage | null> => {
    const { response, text, answer } = await fetchActivity(peer, sessionId, fetchLimit);
    seen.answer = answer;
    if (!response.ok) return null;
    const page = peerActivityPageSchema.safeParse(parseJsonOrNull(text));
    return page.success ? page.data : null;
  };
  const cached = await peer.cache.loadFeed(key, fetchFirst);
  const page = cached ? peer.cache.page(key, limit) : null;
  if (page !== null) return json(page);
  // Not cached: an error answer, a page this hub cannot read, or a request that shared another's fetch. Ask for the page itself.
  return seen.answer ?? (await fetchActivity(peer, sessionId, fetchLimit)).answer;
}

async function activity(peer: PeerMonitor, sessionId: string, search: URLSearchParams, limits: PageLimits): Promise<Response | null> {
  const limit = requestedLimit(search, limits);
  if (limit === null) return null;
  const page = peer.cache.page(decodeURIComponent(sessionId), limit);
  return page === null ? activityFromPeer(peer, sessionId, limit) : json(page);
}

/** The cached answer for a GET, or null when this request has to go to the peer. */
export async function serveFromCache(peer: PeerMonitor, path: string, search: URLSearchParams, limits: PageLimits): Promise<Response | null> {
  if (!peer.streamLive()) return null;
  const machine = peer.cache.machine();
  if (path === "/v1/machine") return machine === null ? null : json(machine);
  // The cache holds the main list only: any query (`scope=all` for Older chats) goes to the peer.
  if (path === "/v1/sessions") return search.size === 0 ? json(peer.cache.sessions()) : null;
  const match = ACTIVITY_PATH.exec(path);
  return match?.[1] === undefined ? null : activity(peer, match[1], search, limits);
}
