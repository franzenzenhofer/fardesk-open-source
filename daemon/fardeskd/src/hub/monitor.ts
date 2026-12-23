// Watches one peer: a live upstream stream for the cache plus a periodic GET /v1/machine probe for online/latency.
import type { HubReason } from "../contract/schema.js";
import { readPeerEvent, readPeerSessions } from "./tolerantPeer.js";
import { MAX_ANSWER_BYTES, readPeerJson } from "../core/boundedRead.js";
import { FardeskError } from "../core/errors.js";
import { parseJsonOrNull } from "../core/json.js";
import type { Logger } from "../core/log.js";
import { createPeerCache } from "./cache.js";
import type { PeerCache } from "./cache.js";
import { callPeer, PROBE_TIMEOUT_MS, probePeer, RECHECK_TIMEOUT_MS } from "./probe.js";
import type { PeerCall, PeerLink, ProbeResult } from "./probe.js";
import { NOT_LINKED, NOT_ON_TAILSCALE, SLOW_ANSWER } from "./failure.js";
import { createPresence, isNoAnswer, logByAnswer } from "./presence.js";
import type { TailnetPeers } from "./tailnetPeers.js";
import { openUpstream } from "./upstream.js";

export type { PeerCall } from "./probe.js";

const RECONCILE_FAILED = "hub_reconcile_failed";
const PROBE_ROUND_FAILED = "hub_probe_round_failed";

/** `problem`: a sentence for a non-specialist; `detail`: the technical cause, for support. Both null while online. */
export type PeerStatus = { online: boolean; lastSeen: string | null; latencyMs: number | null; problem: string | null; detail: string | null; reason: HubReason | null };

export type PeerMonitor = {
  readonly name: string;
  readonly cache: PeerCache;
  status(): PeerStatus;
  /** True while the upstream stream is open, i.e. while the cache is current. */
  streamLive(): boolean;
  /** Receives the raw text of every upstream stream message. */
  subscribe(listener: (raw: string) => void): () => void;
  /** One authorised request to the peer; throws `machine_offline` when it does not answer. */
  call(call: PeerCall): Promise<Response>;
  /** Asks the peer now instead of trusting the last probe; resolves to the status after that look. */
  recheck(): Promise<PeerStatus>;
  close(): void;
};

export type MonitorOptions = {
  name: string;
  url: string;
  token: string | null;
  probeMs: number;
  log: Logger;
  /** The hub's own Tailscale view of its peers; without it a peer that does not answer stays "not-reachable". */
  tailnet?: TailnetPeers;
  /** Called each time the peer came back: at its first answer, after it was offline, and after its stream broke (a daemon starts again faster than the probe looks). */
  onOnline?: () => void;
};

type Listeners = Set<(raw: string) => void>;

export function ingest(cache: PeerCache, listeners: Listeners, log: Logger, name: string): (raw: string) => void {
  return (raw) => {
    // The app reads every event tolerantly (VERSIONING.md), so the raw event always goes on to it; only the hub's own
    // cache skips an event it cannot read, such as a new event type of a newer 4.x peer.
    const event = readPeerEvent(parseJsonOrNull(raw), (reason) => { log.warn("hub_unreadable_session", { peer: name, reason }); });
    if (event === null) log.warn("hub_unreadable_event", { peer: name });
    else cache.apply(event);
    for (const listener of listeners) listener(raw);
  };
}

/** `broken`: the stream ended since the peer last counted as back. */
type Shared = { status: PeerStatus; live: boolean; broken: boolean };

function tell(listeners: Listeners, event: unknown): void {
  const raw = JSON.stringify(event);
  for (const listener of listeners) listener(raw);
}

/**
 * Re-reads the peer's session list. Clients get a fresh hello only when a session left the list (the stream cannot
 * say that); otherwise one session event per session that really changed. Resolves to the failure, if any.
 */
async function reconcile(link: PeerLink, cache: PeerCache, listeners: Listeners, log: Logger): Promise<Error | null> {
  const readStartedAt = Date.now();
  try {
    const response = await callPeer(link, { method: "GET", path: "/v1/sessions", timeoutMs: PROBE_TIMEOUT_MS });
    const body = await readPeerJson(response, MAX_ANSWER_BYTES, link.name);
    if (!Array.isArray(body)) throw new Error(`the session list is not a list (HTTP ${response.status})`);
    const sessions = readPeerSessions(body, (reason) => { log.warn("hub_unreadable_session", { peer: link.name, reason }); });
    const diff = cache.reconcileSessions(sessions, readStartedAt);
    if (diff.kind === "changed") for (const session of diff.sessions) tell(listeners, { type: "session", session });
    const machine = cache.machine();
    if (diff.kind === "removed" && machine !== null) tell(listeners, { type: "hello", machine, sessions: diff.sessions });
    return null;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

type ProbeDeps = { link: PeerLink; cache: PeerCache; shared: Shared; listeners: Listeners; log: Logger; tailnet: TailnetPeers | undefined; onOnline: (() => void) | undefined };

/** Probes in a row that may time out before an online peer counts as offline. */
export const SLOW_PROBES_TOLERATED = 2;

/**
 * The status after one probe. A busy Mac answered in up to 4.6 s and once not within 5 s
 * (audit 2026-11-16, F1/F2): one slow probe must not blank its sessions everywhere, so a single
 * timeout keeps an online peer online. A refused connection is definitive at once.
 */
export function nextStatus(previous: PeerStatus, result: ProbeResult, slowInARow: number): PeerStatus {
  if (result.online) return { online: true, lastSeen: new Date().toISOString(), latencyMs: result.latencyMs, problem: null, detail: null, reason: null };
  const tolerated = previous.online && result.timedOut && slowInARow <= SLOW_PROBES_TOLERATED;
  if (tolerated) return { ...previous, latencyMs: null, problem: SLOW_ANSWER, detail: result.detail, reason: "slow" };
  return { online: false, lastSeen: previous.lastSeen, latencyMs: result.latencyMs, problem: result.problem, detail: result.detail, reason: result.reason };
}

/**
 * A peer that did not answer at all, while this machine's own Tailscale shows its node offline, is not on Tailscale (or
 * asleep): that is definitive, so it is neither "slow" nor tolerated as a single late probe.
 */
export async function withTailnetView(result: ProbeResult, address: string, tailnet: TailnetPeers | undefined): Promise<ProbeResult> {
  if (tailnet === undefined || result.online || result.reason !== "not-reachable" || !(await tailnet.isOffline(address))) return result;
  return { ...result, timedOut: false, problem: NOT_ON_TAILSCALE, detail: "tailscale status: peer Online=false", reason: "not-on-tailscale" };
}

/** The probe loop plus a fresh look on demand; both write the one status of the peer. */
type Watch = { stop(): void; recheck(): Promise<PeerStatus> };

/**
 * Writes a probe result into the peer's one status. The log follows the status: a peer is logged away when the hub counts
 * it away, not at its first late probe.
 */
function statusKeeper({ link, cache, shared, log, onOnline }: ProbeDeps): (result: ProbeResult) => void {
  let slowInARow = 0;
  const presence = createPresence(link.name, log);
  return (result) => {
    if (result.machine !== null) cache.setMachine(result.machine);
    slowInARow = result.timedOut ? slowInARow + 1 : 0;
    const wasOnline = shared.status.online;
    shared.status = nextStatus(shared.status, result, slowInARow);
    if (!shared.status.online) presence.away(shared.status);
    else if (result.online) presence.answered();
    const isBack = shared.status.online && (!wasOnline || (shared.broken && shared.live));
    if (!isBack) return;
    shared.broken = false;
    onOnline?.();
  };
}

/** A session list that failed while the probe answered: info when it got no answer (a weak link), else a warning. */
function logReconcileFailure(log: Logger, peer: string, failure: Error): void {
  logByAnswer(log, RECONCILE_FAILED, { peer, error: String(failure) }, isNoAnswer(failure));
}

/**
 * A look now, for an owner action while the status says away: an answer counts at once; no answer leaves the status to the
 * probe loop and only says why. Owner actions that come together share one look.
 */
function lookNow(deps: ProbeDeps, address: string, apply: (result: ProbeResult) => void): () => Promise<PeerStatus> {
  let looking: Promise<PeerStatus> | null = null;
  const look = async (): Promise<PeerStatus> => {
    const result = await withTailnetView(await probePeer(deps.link, RECHECK_TIMEOUT_MS), address, deps.tailnet);
    if (result.online) apply(result);
    return result.online ? deps.shared.status : { ...deps.shared.status, problem: result.problem, detail: result.detail, reason: result.reason };
  };
  return async () => {
    looking ??= look().finally(() => { looking = null; });
    return looking;
  };
}

/** One probe round; a throw (a listener, a log sink) is logged, so it cannot end the watch and freeze the peer's status. */
async function guarded(round: () => Promise<void>, log: Logger, peer: string): Promise<void> {
  try {
    await round();
  } catch (error) {
    log.error(PROBE_ROUND_FAILED, { peer, error: String(error) });
  }
}

function watchProbe(deps: ProbeDeps, probeMs: number): Watch {
  const { link, cache, listeners, log, tailnet } = deps;
  const address = new URL(link.baseUrl).hostname;
  let timer: NodeJS.Timeout | null = null;
  let closed = false;
  const apply = statusKeeper(deps);
  const round = async (): Promise<void> => {
    const [probed, reconcileFailure] = await Promise.all([probePeer(link), reconcile(link, cache, listeners, log)]);
    const result = await withTailnetView(probed, address, tailnet);
    if (closed) return;
    apply(result);
    if (result.online && reconcileFailure !== null) logReconcileFailure(log, link.name, reconcileFailure);
  };
  const loop = async (): Promise<void> => {
    await guarded(round, log, link.name);
    if (!closed) timer = setTimeout(() => { void loop(); }, probeMs);
  };
  void loop();
  return {
    stop(): void {
      closed = true;
      if (timer !== null) clearTimeout(timer);
    },
    recheck: lookNow(deps, address, apply),
  };
}

export function createPeerMonitor(options: MonitorOptions): PeerMonitor {
  const { name, token } = options;
  const link = token === null ? null : { name, baseUrl: options.url.replace(/\/+$/, ""), token };
  const cache = createPeerCache();
  const listeners = new Set<(raw: string) => void>();
  const shared: Shared = { status: { online: false, lastSeen: null, latencyMs: null, ...(link === null ? NOT_LINKED : { problem: "not checked yet", detail: null, reason: "unknown" as const }) }, live: false, broken: false };
  const onMessage = ingest(cache, listeners, options.log, name);
  const upstream = link === null ? null : openUpstream({ baseUrl: link.baseUrl, token: link.token, onMessage, onLive: (isLive) => { shared.live = isLive; shared.broken ||= !isLive; } });
  const watch = link === null ? null : watchProbe({ link, cache, shared, listeners, log: options.log, tailnet: options.tailnet, onOnline: options.onOnline }, options.probeMs);
  return {
    name,
    cache,
    status: () => shared.status,
    streamLive: () => shared.live,
    subscribe(listener): () => void {
      listeners.add(listener);
      return (): void => { listeners.delete(listener); };
    },
    recheck: async () => (watch === null ? shared.status : watch.recheck()),
    call: async (call) => (link === null ? Promise.reject(new FardeskError("machine_offline", `${name} is ${NOT_LINKED.detail}`)) : callPeer(link, call)),
    close(): void {
      watch?.stop();
      upstream?.close();
    },
  };
}
