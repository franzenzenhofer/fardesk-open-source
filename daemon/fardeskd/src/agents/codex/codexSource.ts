// Codex chats as a session source next to Claude's: the thread index lists them, the rollout file of a chat that is
// running (or was written to a moment ago) is followed by its appended bytes, and every other chat costs no file read.
import type { Activity } from "../../contract/schema.js";
import type { Logger } from "../../core/log.js";
import { createAppendReader, statsOf } from "../../feed/appendReader.js";
import { createRolloutFold } from "./rolloutFold.js";
import type { RolloutFacts, RolloutFold } from "./rolloutFold.js";
import { lockedThreadIds, readThreads } from "./threadIndex.js";
import type { CodexThread, RejectedRow } from "./threadIndex.js";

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
  /** The chat's row of the index cannot be read: it is shown as it was last read, and nothing is done with it. */
  stale: boolean;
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
  /** Where a home that cannot be read is told, once per home and problem. */
  log: Pick<Logger, "error">;
};

type Follow = { reader: ReturnType<typeof createAppendReader>; fold: RolloutFold; mtimeMs: number | null };
type Entry = { thread: CodexThread; home: CodexHome; locked: boolean; follow: Follow | null; stale: boolean };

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
    stale: entry.stale,
  };
}

/** The problem each part of a home (its index, its locks) has now, so that the same problem is logged once and not at every refresh. */
type Failures = Map<string, string>;
type Part = "index" | "locks";

/** Logs a part of a home that cannot be read, once per home, part and problem. */
function homeFailed(deps: CodexSourceDeps, failures: Failures, where: { home: CodexHome; part: Part }, error: unknown): void {
  const key = `${where.part}:${where.home.path}`;
  const problem = String(error);
  if (failures.get(key) === problem) return;
  failures.set(key, problem);
  deps.log.error("codex_refresh_failed", { home: where.home.name, part: where.part, error: problem });
}

/** Logs rows of a home's index that do not fit, once per home and problem: how many and which columns, no content. */
function rowsRejected(deps: CodexSourceDeps, failures: Failures, home: CodexHome, rejected: readonly RejectedRow[]): void {
  const key = `rows:${home.path}`;
  if (rejected.length === 0) {
    failures.delete(key);
    return;
  }
  const fields = [...new Set(rejected.flatMap((row) => row.fields))].sort().join(", ");
  const problem = `${rejected.length}: ${fields}`;
  if (failures.get(key) === problem) return;
  failures.set(key, problem);
  deps.log.error("codex_rows_unreadable", { home: home.name, rows: rejected.length, fields });
}

/** The thread ids a home has loaded; locks that cannot be read count as none (logged), so the other homes still list. */
function locksOf(deps: CodexSourceDeps, failures: Failures, home: CodexHome): HomeLocks {
  try {
    const ids = lockedThreadIds(home.path);
    failures.delete(`locks:${home.path}`);
    return { home, ids };
  } catch (error) {
    homeFailed(deps, failures, { home, part: "locks" }, error);
    return { home, ids: new Set() };
  }
}

/** The reader of a chat is bound to one file: a thread that moved (another rollout path or home) is read anew. */
function followOf(known: Entry | undefined, thread: CodexThread, home: CodexHome): Follow | null {
  return known?.home.path === home.path && known.thread.rolloutPath === thread.rolloutPath ? known.follow : null;
}

type Scanned = { entries: Map<string, Entry>; failures: Failures };

/** Takes over one home's index: the chats it lists, and as stale those whose row does not fit. Returns their ids. */
function scanHome(deps: CodexSourceDeps, { entries, failures }: Scanned, { home, ids }: HomeLocks): string[] {
  const known = new Set([...entries].filter(([, entry]) => entry.home.path === home.path).map(([id]) => id));
  const { threads, rejected, uncertain } = readThreads(home.path, deps.limit, ids, known);
  for (const thread of threads) {
    entries.set(thread.id, { thread, home, locked: false, follow: followOf(entries.get(thread.id), thread, home), stale: false });
  }
  for (const id of uncertain) {
    const entry = entries.get(id);
    if (entry !== undefined) entry.stale = true;
  }
  rowsRejected(deps, failures, home, rejected);
  return [...threads.map((thread) => thread.id), ...uncertain];
}

/**
 * Reads the index of every home again; chats that are no longer in it (or whose home is gone) are dropped. A home that
 * cannot be read keeps its chats of the last good read: the homes after it are still listed.
 */
function scan(deps: CodexSourceDeps, state: Scanned, homes: readonly HomeLocks[]): void {
  const { entries, failures } = state;
  const seen = new Set<string>();
  for (const locks of homes) {
    const { home } = locks;
    try {
      for (const id of scanHome(deps, state, locks)) seen.add(id);
      failures.delete(`index:${home.path}`);
    } catch (error) {
      homeFailed(deps, failures, { home, part: "index" }, error);
      for (const [id, entry] of entries) if (entry.home.path === home.path) seen.add(id);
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
  const failures: Failures = new Map();
  const whole = new Map<string, WholeRead>();
  let scannedAt: number | null = null;
  return {
    refresh(): CodexView[] {
      const now = deps.now();
      const homes = deps.homes().map((home) => locksOf(deps, failures, home));
      if (scannedAt === null || now - scannedAt >= deps.scanMs) {
        scan(deps, { entries, failures }, homes);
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
  const { size, mtimeMs, identity } = statsOf(thread.rolloutPath);
  const key = `${thread.rolloutPath}:${identity}:${mtimeMs}:${size}`;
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
