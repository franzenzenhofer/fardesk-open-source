// The pi chats as a session source next to the other agents' (PLAN-AGENT-ADAPTERS): every session file of the pi homes is
// followed by its appended bytes and folded into facts and feed rows. The core adds the overlays and publishes the facts;
// the new feed rows are announced here, like every source does.
import { sep } from "node:path";
import type { Activity } from "../../contract/schema.js";
import { announceChangedRows } from "../../feed/announce.js";
import type { RowSnapshot } from "../../feed/announce.js";
import { createAppendReader } from "../../feed/appendReader.js";
import type { AppendReader } from "../../feed/appendReader.js";
import type { StoreDeps } from "../../sessions/storeDeps.js";
import type { SessionFacts, SessionSource, SourceRecord } from "../types.js";
import { buildFacts } from "./facts.js";
import { listSessionFiles } from "./files.js";
import type { PiFile } from "./files.js";
import { createPiFold } from "./fold.js";
import type { PiFold } from "./fold.js";
import type { Liveness } from "./liveness.js";
import { statusesOf } from "./status.js";
import type { StatusEntry } from "./status.js";
import type { PiFacts } from "./fold.js";
import type { PiHome } from "./config.js";

import type { OwnedView } from "../ownedView.js";
export { NO_OWNED_CHATS } from "../ownedView.js";
export type { OwnedView } from "../ownedView.js";

export type PiSourceDeps = {
  store: StoreDeps;
  homes: readonly PiHome[];
  recentMs: number;
  /** `agents.pi.rpc`: chats can be resumed (and, once running, written to). */
  rpc: boolean;
  liveness: Liveness;
  owned: OwnedView;
  now(): number;
};

type Entry = {
  file: PiFile;
  reader: AppendReader;
  fold: PiFold;
  /** The file was read at least once. */
  read: boolean;
  /** The listing saw the file written after the last read. */
  stale: boolean;
  /** When the file was last written, as the last read (or the listing) saw it. */
  mtimeMs: number;
  /** What clients were told about the feed rows (id to JSON); null until the chat is first followed: what a file holds then is the state, not news. */
  sent: RowSnapshot | null;
  current: SessionFacts | null;
};

type Parts = { deps: PiSourceDeps; entries: Map<string, Entry>; scannedAt: number | null };

const newEntry = (file: PiFile): Entry => ({ file, reader: createAppendReader(file.path), fold: createPiFold(), read: false, stale: true, mtimeMs: file.mtimeMs, sent: null, current: null });

const isUnder = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder}${sep}`);

/** The file is a chat Fardesk runs (its pi lives): it stays listed beyond the history limit, so its routes still find it. */
function ownedFile(parts: Parts, path: string): boolean {
  const id = parts.entries.get(path)?.fold.facts()?.id;
  return id !== undefined && parts.deps.owned.state(id) !== null;
}

/**
 * The files of every home (newest first, at most `maxEnded` per home, plus the chats Fardesk runs). A folder or file that
 * cannot be read is logged on its own, a home that cannot be listed at all is logged and the others are still looked at;
 * the chats below whatever failed keep their last known state for this scan (like codex) instead of vanishing with their colours.
 */
function scan(parts: Parts): void {
  const listed = new Map<string, PiFile>();
  const unreadable: string[] = [];
  const log = parts.deps.store.log;
  const keep = (path: string): boolean => ownedFile(parts, path);
  for (const home of parts.deps.homes) {
    const skip = (path: string, error: unknown): void => {
      unreadable.push(path);
      log.error("pi_refresh_failed", { home: home.name, path, error: String(error) });
    };
    try {
      for (const file of listSessionFiles(home, parts.deps.store.limits.maxEnded, skip, keep)) listed.set(file.path, file);
    } catch (error) {
      skip(home.sessionsDir, error);
    }
  }
  for (const path of parts.entries.keys()) if (!listed.has(path) && !unreadable.some((folder) => isUnder(path, folder))) parts.entries.delete(path);
  for (const file of listed.values()) {
    const known = parts.entries.get(file.path);
    const entry = known ?? newEntry(file);
    entry.stale = known === undefined || known.mtimeMs !== file.mtimeMs;
    entry.file = file;
    parts.entries.set(file.path, entry);
  }
}

const isActive = (parts: Parts, entry: Entry): boolean => entry.fold.facts()?.turnOpen === true || parts.deps.now() - entry.mtimeMs < parts.deps.recentMs;

/** The announcements of a chat: the rows that are new or changed (a tool call that got its result) since the last time. */
function announce(parts: Parts, entry: Entry): void {
  const id = entry.fold.facts()?.id;
  const rows = entry.fold.activities();
  if (id === undefined) return;
  entry.sent = announceChangedRows(rows, entry.sent, (activity) => { parts.deps.store.bus.publish({ type: "activity", sessionId: id, activity }); });
}

function follow(parts: Parts, entry: Entry): void {
  const read = entry.reader.read();
  if (read.restarted) entry.fold = createPiFold();
  entry.fold.apply(read.lines);
  entry.mtimeMs = read.mtimeMs ?? entry.mtimeMs;
  entry.read = true;
  entry.stale = false;
  if (read.lines.length > 0 || read.restarted) announce(parts, entry);
}

/** Reads what changed: the files the listing saw written, the chats that are active, and, a few per refresh, those never read yet. */
function followAll(parts: Parts): void {
  let firstReads = parts.deps.store.limits.maxEndedReadsPerRefresh;
  for (const entry of parts.entries.values()) {
    if (!entry.read) {
      if (firstReads <= 0) continue;
      firstReads -= 1;
    } else if (!entry.stale && !isActive(parts, entry)) continue;
    followOne(parts, entry);
  }
}

/** A file that cannot be read now (its folder lost its permissions) keeps its last state for this scan and is read again at the next one. */
function followOne(parts: Parts, entry: Entry): void {
  try {
    follow(parts, entry);
  } catch (error) {
    parts.deps.store.log.error("pi_refresh_failed", { home: entry.file.home.name, path: entry.file.path, error: String(error) });
  }
}

/** A chat that has a header, with what the status rule looks at. */
type Known = StatusEntry & { entry: Entry; fold: PiFacts };

function knownOf(parts: Parts): Known[] {
  return [...parts.entries.values()].flatMap((entry) => {
    const fold = entry.fold.facts();
    return fold === null ? [] : [{ entry, fold, cwd: fold.cwd, lastWriteMs: entry.mtimeMs, turnOpen: fold.turnOpen, owned: parts.deps.owned.state(fold.id) }];
  });
}

/** Builds the facts of every chat again (the status of one depends on the others of its folder). A chat without a header has none. */
function rebuild(parts: Parts): void {
  const { deps } = parts;
  for (const entry of parts.entries.values()) entry.current = null;
  for (const { entry: known, status } of statusesOf({ entries: knownOf(parts), counts: deps.liveness.counts(), now: deps.now(), recentMs: deps.recentMs })) {
    const { entry, fold } = known;
    const owned = known.owned === null ? null : { pid: deps.owned.pid(fold.id), state: known.owned };
    entry.current = buildFacts({ fold, home: entry.file.home.name, status, owned, writtenAtMs: entry.mtimeMs, rpc: deps.rpc, maxChars: deps.store.summaryMaxChars });
  }
}

function byId(parts: Parts, sessionId: string): Entry | undefined {
  return [...parts.entries.values()].find((entry) => entry.current?.id === sessionId);
}

function refresh(parts: Parts, full: boolean): void {
  const now = parts.deps.now();
  if (full || parts.scannedAt === null || now - parts.scannedAt >= (parts.deps.store.transcriptScanMs ?? 0)) {
    scan(parts);
    parts.scannedAt = now;
  }
  followAll(parts);
  parts.deps.liveness.poll();
  rebuild(parts);
}

export function createPiSessionSource(deps: PiSourceDeps): SessionSource {
  const parts: Parts = { deps, entries: new Map(), scannedAt: null };
  const currentOf = (sessionId: string): SessionFacts | undefined => byId(parts, sessionId)?.current ?? undefined;
  return {
    refresh: (full): void => { refresh(parts, full); },
    list: () => [...parts.entries.values()].flatMap((entry) => (entry.current === null ? [] : [entry.current])),
    find: currentOf,
    activities: (sessionId): readonly Activity[] => byId(parts, sessionId)?.fold.activities() ?? [],
    unreadable: () => [...parts.entries.values()].filter((entry) => entry.fold.unsupported()).length,
    close: (): void => undefined,
    present: () => [...parts.entries.values()].flatMap((entry) => entry.fold.facts()?.id ?? []),
    recompute: (): void => { rebuild(parts); },
    record(sessionId): SourceRecord | undefined {
      const entry = byId(parts, sessionId);
      return entry === undefined ? undefined : { transcriptPath: entry.file.path, process: null, permissionMode: null, home: null };
    },
  };
}
