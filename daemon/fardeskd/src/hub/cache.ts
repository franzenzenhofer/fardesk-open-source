// What the hub remembers of one peer: its machine, its sessions and the latest activity rows of some sessions.
import { z } from "zod";
import type { SessionSummary } from "../contract/schema.js";
import { BROKER_ID_PREFIX } from "../permissions/broker.js";
import { keepsRequest } from "../sessions/feed.js";
import type { PeerActivity, PeerActivityPage, PeerMachine, PeerStreamEvent } from "./tolerantPeer.js";

export const MAX_CACHED_ROWS = 200;

type Feed = { rows: PeerActivity[]; hasMore: boolean };

export type PeerCache = {
  machine(): PeerMachine | null;
  setMachine(machine: PeerMachine): void;
  sessions(): SessionSummary[];
  /** Applies one upstream stream event (hello replaces everything the stream told us before). */
  apply(event: PeerStreamEvent): void;
  /** The newest `limit` cached rows of the session, or null when no page of it was fetched yet. */
  page(sessionId: string, limit: number): PeerActivityPage | null;
  /**
   * Fetches the first page of a session's feed and installs it. Events that arrive while the page is on its way are
   * held back and merged after it (by row id), so the newest row is never lost; concurrent callers share one fetch, so
   * an older snapshot cannot replace a newer one. `fetchFirst` resolves to null when there is nothing to cache (an
   * error answer, a page the hub cannot read). Resolves to whether a feed is cached now.
   */
  loadFeed(sessionId: string, fetchFirst: () => Promise<PeerActivityPage | null>): Promise<boolean>;
  /**
   * Takes the peer's own session list, read over HTTP from `readStartedAt` on (ms epoch), into the cache (feeds stay).
   * The stream never says that a session went away, so without this the hub keeps stale sessions "working" forever.
   * A session the stream touched after the read started is newer than the snapshot and is never overwritten or dropped by it.
   */
  reconcileSessions(sessions: SessionSummary[], readStartedAt: number): SessionDiff;
};

/** none: nothing to tell clients. changed: only these sessions are new or differ (send them one by one). removed: a session left the list, so clients need the whole list (a hello). */
export type SessionDiff =
  | { kind: "none" }
  | { kind: "changed"; sessions: SessionSummary[] }
  | { kind: "removed"; sessions: SessionSummary[] };

type State = {
  machine: PeerMachine | null;
  sessions: Map<string, SessionSummary>;
  feeds: Map<string, Feed>;
  touched: Map<string, number>;
  /** Rows that arrived for a feed whose first page is still being fetched. */
  held: Map<string, PeerActivity[]>;
  /** The first page on its way per session. Only the load listed here may install: a hello or a removal takes it off. */
  loads: Map<string, Promise<boolean>>;
};

const isNewerThanRead = (state: State, id: string, readStartedAt: number): boolean => (state.touched.get(id) ?? 0) >= readStartedAt;

function differs(current: SessionSummary | undefined, next: SessionSummary): boolean {
  return current === undefined || JSON.stringify(current) !== JSON.stringify(next);
}

function forgetLoad(state: State, sessionId: string): void {
  state.loads.delete(sessionId);
  state.held.delete(sessionId);
}

function reconcile(state: State, next: SessionSummary[], readStartedAt: number): SessionDiff {
  const listed = new Set(next.map((session) => session.id));
  const removed = [...state.sessions.keys()].filter((id) => !listed.has(id) && !isNewerThanRead(state, id, readStartedAt));
  const changed = next.filter((session) => !isNewerThanRead(state, session.id, readStartedAt) && differs(state.sessions.get(session.id), session));
  // The feed goes with its session (#301): kept, it would take every later row of that id until the next hello. A first
  // page still on its way goes too, with its held rows (#519): it may not bring the feed back.
  for (const id of removed) {
    state.sessions.delete(id);
    state.touched.delete(id);
    state.feeds.delete(id);
    forgetLoad(state, id);
  }
  for (const session of changed) state.sessions.set(session.id, session);
  if (removed.length > 0) return { kind: "removed", sessions: [...state.sessions.values()] };
  return changed.length === 0 ? { kind: "none" } : { kind: "changed", sessions: changed };
}

function upsert(feed: Feed, activity: PeerActivity): void {
  const index = feed.rows.findIndex((row) => row.id === activity.id);
  if (index === -1) feed.rows.push(activity);
  else feed.rows[index] = activity;
  if (feed.rows.length > MAX_CACHED_ROWS) {
    feed.rows.splice(0, feed.rows.length - MAX_CACHED_ROWS);
    feed.hasMore = true;
  }
}

/** The facts of a request row that the keep rule reads; anything else on the row passes through untouched. */
const requestFactsSchema = z.looseObject({
  kind: z.enum(["permission", "question", "dialog"]),
  state: z.string(),
  messages: z.array(z.looseObject({ state: z.string(), sessionId: z.string().optional() })).optional(),
});

// The peer's own feed lists a broker request (`req-...` id) only while its page keeps it (open, or a settled cold
// question the transcript cannot show): otherwise the transcript row of the same tool call (its own `toolu_` id) is the
// one record. The stream still carries every resolved request, so the cache applies the member's own rule (keepsRequest),
// or an answered question shows twice (F5, 2026-11-16) and a request at the terminal goes missing (#301).
function isDroppedRequest(activity: PeerActivity, sessionId: string): boolean {
  if (!activity.id.startsWith(BROKER_ID_PREFIX)) return false;
  const request = requestFactsSchema.safeParse(activity);
  return request.success && !keepsRequest(request.data, sessionId);
}

function applyActivity(feed: Feed, sessionId: string, activity: PeerActivity): void {
  if (!isDroppedRequest(activity, sessionId)) {
    upsert(feed, activity);
    return;
  }
  const index = feed.rows.findIndex((row) => row.id === activity.id);
  if (index !== -1) feed.rows.splice(index, 1);
}

function applyEvent(state: State, event: PeerStreamEvent): void {
  if (event.type === "hello") {
    state.machine = event.machine;
    state.sessions.clear();
    state.touched.clear();
    state.feeds.clear();
    state.loads.clear();
    state.held.clear();
    for (const session of event.sessions) {
      state.sessions.set(session.id, session);
      state.touched.set(session.id, Date.now());
    }
  } else if (event.type === "session") {
    state.sessions.set(event.session.id, event.session);
    state.touched.set(event.session.id, Date.now());
  } else if (event.type === "activity") {
    const feed = state.feeds.get(event.sessionId);
    if (feed !== undefined) applyActivity(feed, event.sessionId, event.activity);
    else state.held.get(event.sessionId)?.push(event.activity);
  }
}

function install(state: State, sessionId: string, page: PeerActivityPage): void {
  const feed: Feed = { rows: [...page.items], hasMore: page.nextBefore !== null };
  state.feeds.set(sessionId, feed);
  for (const activity of state.held.get(sessionId) ?? []) applyActivity(feed, sessionId, activity);
}

function loadFeed(state: State, sessionId: string, fetchFirst: () => Promise<PeerActivityPage | null>): Promise<boolean> {
  const running = state.loads.get(sessionId);
  if (running !== undefined) return running;
  state.held.set(sessionId, []);
  const isCurrent = (): boolean => state.loads.get(sessionId) === load;
  const load: Promise<boolean> = fetchFirst().then(
    (page) => {
      if (page === null || !isCurrent()) return false;
      install(state, sessionId, page);
      return true;
    },
  ).finally(() => {
    if (isCurrent()) forgetLoad(state, sessionId);
  });
  state.loads.set(sessionId, load);
  return load;
}

function pageOf(feed: Feed, limit: number): PeerActivityPage {
  const start = Math.max(0, feed.rows.length - limit);
  const items = feed.rows.slice(start);
  const older = start > 0 || feed.hasMore;
  return { items, nextBefore: older ? (items[0]?.id ?? null) : null };
}

export function createPeerCache(): PeerCache {
  const state: State = { machine: null, sessions: new Map(), feeds: new Map(), touched: new Map(), held: new Map(), loads: new Map() };
  return {
    machine: () => state.machine,
    setMachine(next): void {
      state.machine = next;
    },
    sessions: () => [...state.sessions.values()],
    apply(event): void {
      applyEvent(state, event);
    },
    page(sessionId, limit): PeerActivityPage | null {
      const feed = state.feeds.get(sessionId);
      if (feed === undefined) return null;
      const holdsLess = feed.rows.length < Math.min(limit, MAX_CACHED_ROWS);
      return holdsLess && feed.hasMore ? null : pageOf(feed, limit);
    },
    loadFeed: (sessionId, fetchFirst) => loadFeed(state, sessionId, fetchFirst),
    reconcileSessions: (sessions, readStartedAt) => reconcile(state, sessions, readStartedAt),
  };
}
