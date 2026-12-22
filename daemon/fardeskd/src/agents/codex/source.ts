// The Codex chats as a session source (PLAN-AGENT-ADAPTERS): listed read only next to the sessions of other agents. They
// have no process, no registry file and no hooks, so the source keeps them in a map of its own and hands out facts,
// records and feed rows; the core adds the overlays and publishes.
import type { SessionFacts, SessionSource, SourceRecord } from "../types.js";
import type { Activity } from "../../contract/schema.js";
import type { StoreDeps } from "../../sessions/storeDeps.js";
import { announceChangedRows } from "../../feed/announce.js";
import type { RowSnapshot } from "../../feed/announce.js";
import { buildCodexFacts } from "./codexSummary.js";
import { createCodexSource } from "./codexSource.js";
import type { CodexSource, CodexView } from "./codexSource.js";
import { NO_OWNED_CHATS } from "./owned.js";
import type { OwnedView } from "./owned.js";

/** How long after its last write a chat that holds no lock still counts as running while a turn is open. */
export const CODEX_RECENT_MS = 180_000;

type Entry = {
  view: CodexView;
  /** What clients were told about the feed rows; null until the chat is first followed. Kept while the chat sleeps, so rows written meanwhile are news when it wakes. */
  sent: RowSnapshot | null;
  current: SessionFacts | null;
};

/**
 * What the runtime of this machine adds: the chats Fardesk runs itself, and whether Fardesk can write to Codex at all.
 * `asks`: the chat runs through the app-server, so Codex asks the phone; `notices`: lines Fardesk adds to its feed.
 */
export type CodexWrites = { owned: OwnedView; writable: boolean; asks?: (sessionId: string) => boolean; notices?: (sessionId: string) => readonly Activity[] };

/** A bare store (no runtime) shows every Codex chat read only. */
const READ_ONLY_WRITES: CodexWrites = { owned: NO_OWNED_CHATS, writable: false };

type Parts = { deps: StoreDeps; reader: CodexSource; entries: Map<string, Entry>; writes: CodexWrites };

/** The chat's rows: what Codex wrote, with Fardesk's own lines at their time. */
function rowsOf({ reader, writes }: Parts, sessionId: string): readonly Activity[] {
  const notices = writes.notices?.(sessionId) ?? [];
  const rows = reader.activities(sessionId);
  return notices.length === 0 ? rows : [...rows, ...notices].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
}

/** The entry for `view`. What a chat already holds when its file is first followed is the state, not news. */
function takeView(parts: Parts, view: CodexView): void {
  const entry: Entry = parts.entries.get(view.id) ?? { view, sent: null, current: null };
  entry.view = view;
  parts.entries.set(view.id, entry);
  if (view.facts === null) return;
  const sessionId = view.id;
  entry.sent = announceChangedRows(rowsOf(parts, sessionId), entry.sent, (activity) => { parts.deps.bus.publish({ type: "activity", sessionId, activity }); });
}

function takeViews(parts: Parts, views: readonly CodexView[]): void {
  for (const view of views) takeView(parts, view);
  const ids = new Set(views.map((view) => view.id));
  for (const id of parts.entries.keys()) if (!ids.has(id)) parts.entries.delete(id);
}

function rebuild({ deps, writes }: Parts, entry: Entry): void {
  const state = writes.owned.state(entry.view.id);
  const owned = state === null ? null : { state, pid: writes.owned.pid(entry.view.id) };
  const asks = owned !== null && writes.asks?.(entry.view.id) === true;
  const pending = asks ? deps.pendingKind(entry.view.id) : null;
  entry.current = buildCodexFacts({ view: entry.view, maxChars: deps.summaryMaxChars, owned, writable: writes.writable, asks, pending });
}

/** Reads the Codex homes again. A home that cannot be read is logged and the chats of the last good read stay: the other agents never wait on it. */
function refresh(parts: Parts, full: boolean): void {
  if (full) parts.reader.invalidate();
  try {
    takeViews(parts, parts.reader.refresh());
  } catch (error) {
    parts.deps.log.error("codex_refresh_failed", { error: String(error) });
  }
  for (const entry of parts.entries.values()) rebuild(parts, entry);
}

/** The source, plus whether a chat's row of the index cannot be read (no action may rest on it then). */
export type CodexSessionSource = SessionSource & { stale(sessionId: string): boolean };

/** Null when there are no Codex homes to look at (the dependency is absent: tests, or Codex turned off). */
export function createCodexSessionSource(deps: StoreDeps, writes: CodexWrites = READ_ONLY_WRITES): CodexSessionSource | null {
  const homes = deps.codexHomes;
  if (homes === undefined) return null;
  const reader = createCodexSource({ homes: () => homes, limit: deps.limits.maxEnded, recentMs: CODEX_RECENT_MS, scanMs: deps.transcriptScanMs ?? 0, now: deps.now ?? Date.now, log: deps.log });
  const parts: Parts = { deps, reader, entries: new Map(), writes };
  return {
    refresh: (full): void => { refresh(parts, full); },
    list: () => [...parts.entries.values()].flatMap((entry) => (entry.current === null ? [] : [entry.current])),
    find: (sessionId) => parts.entries.get(sessionId)?.current ?? undefined,
    activities: (sessionId): readonly Activity[] => (parts.entries.get(sessionId)?.current == null ? [] : rowsOf(parts, sessionId)),
    unreadable: () => 0,
    stale: (sessionId) => parts.entries.get(sessionId)?.view.stale === true,
    close: (): void => undefined,
    present: () => [...parts.entries.keys()],
    recompute(sessionId): void {
      const entry = parts.entries.get(sessionId);
      if (entry !== undefined) rebuild(parts, entry);
    },
    record(sessionId): SourceRecord | undefined {
      const entry = parts.entries.get(sessionId);
      return entry?.current == null ? undefined : { transcriptPath: entry.view.thread.rolloutPath, process: null, permissionMode: null, home: null };
    },
  };
}
