// Codex chats as a session source next to Claude's: the thread index lists them, the rollout file of a chat that is
// running (or was written to a moment ago) is followed by its appended bytes, and every other chat costs no file read.
import type { Activity } from "../../contract/schema.js";
import { createAppendReader, statsOf } from "../../feed/appendReader.js";
import { createRolloutFold } from "./rolloutFold.js";
import type { RolloutFacts, RolloutFold } from "./rolloutFold.js";
import { lockedThreadIds, readThreads } from "./threadIndex.js";
import type { CodexThread } from "./threadIndex.js";

export type CodexHome = { path: string; name: string };
export type CodexStatus = "working" | "idle" | "ended";

export type CodexView = {
  id: string;
  /** The name of the Codex home the chat lives in. */
  home: string;
  thread: CodexThread;
  status: CodexStatus;
  /** What the rollout says; null for a chat whose file is not followed (an ended one). */
  facts: RolloutFacts | null;
  startedAtMs: number;
  updatedAtMs: number;
};

export type CodexSource = {
  /** Lists the chats and follows the files of the running ones. The index is read again every `scanMs` or after `invalidate`. */
  refresh(): CodexView[];
  invalidate(): void;
  /** The feed of one chat: of a followed chat as it stands, of any other read whole (the newest few reads are kept). */
  activities(sessionId: string): Activity[];
};

export type CodexSourceDeps = {
  homes(): readonly CodexHome[];
  /** The most chats listed per home (the newest ones), plus every chat that is loaded right now. */
  limit: number;
  /** How long after its last write a chat without a lock still counts as running when a turn is open. */
  recentMs: number;
  scanMs: number;
  now(): number;
};

type Follow = { reader: ReturnType<typeof createAppendReader>; fold: RolloutFold; mtimeMs: number | null };
type Entry = { thread: CodexThread; home: CodexHome; locked: boolean; follow: Follow | null };

type HomeLocks = { home: CodexHome; ids: ReadonlySet<string> };
type WholeRead = { key: string; fold: RolloutFold };
const WHOLE_READS_KEPT = 8;

function pollFollow(follow: Follow): Follow {
  const read = follow.reader.read();
  const fold = read.restarted ? createRolloutFold() : follow.fold;
  fold.apply(read.lines);
  return { reader: follow.reader, fold, mtimeMs: read.mtimeMs };
}

function newFollow(thread: CodexThread): Follow {
  return { reader: createAppendReader(thread.rolloutPath), fold: createRolloutFold(), mtimeMs: null };
}

function lastWriteMs(entry: Entry): number {
  return Math.max(entry.thread.updatedAtMs, entry.follow?.mtimeMs ?? 0);
}

function statusOf(entry: Entry): CodexStatus {
  const open = entry.follow?.fold.facts().turnOpen === true;
  if (!entry.locked && !open) return "ended";
  return open ? "working" : "idle";
}

function viewOf(entry: Entry): CodexView {
  return {
    id: entry.thread.id,
    home: entry.home.name,
    thread: entry.thread,
    status: statusOf(entry),
    facts: entry.follow?.fold.facts() ?? null,
    startedAtMs: entry.thread.createdAtMs,
    updatedAtMs: lastWriteMs(entry),
  };
}

/** Reads the index of every home again; chats that are no longer in it (or whose home is gone) are dropped. */
function scan(deps: CodexSourceDeps, entries: Map<string, Entry>, homes: readonly HomeLocks[]): void {
  const seen = new Set<string>();
  for (const { home, ids } of homes) {
    for (const thread of readThreads(home.path, deps.limit, ids)) {
      seen.add(thread.id);
      entries.set(thread.id, { thread, home, locked: false, follow: entries.get(thread.id)?.follow ?? null });
    }
  }
  for (const id of entries.keys()) if (!seen.has(id)) entries.delete(id);
}

/** A lock whose chat wrote nothing for this long is left over from a crashed Codex process: the chat counts as ended. */
export const STALE_LOCK_MS = 12 * 60 * 60 * 1000;

function settle(deps: CodexSourceDeps, entry: Entry, locked: boolean, now: number): void {
  entry.locked = locked && now - lastWriteMs(entry) < STALE_LOCK_MS;
  const recent = now - lastWriteMs(entry) < deps.recentMs;
  entry.follow = entry.locked || recent ? pollFollow(entry.follow ?? newFollow(entry.thread)) : null;
}

export function createCodexSource(deps: CodexSourceDeps): CodexSource {
  const entries = new Map<string, Entry>();
  const whole = new Map<string, WholeRead>();
  let scannedAt: number | null = null;
  return {
    refresh(): CodexView[] {
      const now = deps.now();
      const homes = deps.homes().map((home): HomeLocks => ({ home, ids: lockedThreadIds(home.path) }));
      if (scannedAt === null || now - scannedAt >= deps.scanMs) {
        scan(deps, entries, homes);
        scannedAt = now;
      }
      const locks = new Map(homes.map(({ home, ids }) => [home.path, ids]));
      for (const entry of entries.values()) settle(deps, entry, locks.get(entry.home.path)?.has(entry.thread.id) === true, now);
      return [...entries.values()].map(viewOf);
    },
    invalidate(): void {
      scannedAt = null;
    },
    activities(sessionId): Activity[] {
      const entry = entries.get(sessionId);
      if (entry === undefined) return [];
      return [...(entry.follow?.fold ?? wholeFold(whole, entry.thread)).activities()];
    },
  };
}

/** The fold of a file nobody follows: read whole, kept while the file stays as it was. */
function wholeFold(cache: Map<string, WholeRead>, thread: CodexThread): RolloutFold {
  const { size, mtimeMs } = statsOf(thread.rolloutPath);
  const key = `${mtimeMs}:${size}`;
  const hit = cache.get(thread.id);
  if (hit?.key === key) return hit.fold;
  const fold = createRolloutFold();
  fold.apply(createAppendReader(thread.rolloutPath).read().lines);
  cache.delete(thread.id);
  cache.set(thread.id, { key, fold });
  for (const oldest of cache.keys()) {
    if (cache.size <= WHOLE_READS_KEPT) break;
    cache.delete(oldest);
  }
  return fold;
}
