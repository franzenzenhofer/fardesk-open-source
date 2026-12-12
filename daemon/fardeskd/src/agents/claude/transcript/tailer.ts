// Follows one transcript file: reads it once (in bounded pieces), then only the appended bytes on every poll.
import { watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import type { TranscriptLine } from "./lineTypes.js";
import { parseLines } from "./parseLines.js";
import { createLogger, stderrSink } from "../../../core/log.js";
import type { Logger } from "../../../core/log.js";
import { errorCode } from "../../../core/processes.js";
import { startsOver, statsOf } from "../../../feed/appendReader.js";
import { splitLines } from "../../../feed/text.js";
import { readByteRange } from "../homes/files.js";

const NEWLINE = 0x0a;
/** The most read into memory at once: the first read of a very large transcript comes in pieces of this size. */
export const READ_CHUNK_BYTES = 4_000_000;

/**
 * `onLines` gets the lines that are new; after the file started over (emptied, shrunk, deleted or replaced) the
 * whole line list was replaced, and `onLines` is called also when that left no line. `chunkBytes`: the most read at
 * once (a test makes it small). `log`: where a failed poll is reported; absent, the process's standard error.
 */
export type TailerDeps = { path: string; pollMs: number; onLines(lines: TranscriptLine[]): void; chunkBytes?: number; log?: Logger };
export type Tailer = {
  lines(): TranscriptLine[];
  poll(): void;
  close(): void;
};

type ChunkParser = { feed(chunk: Buffer): TranscriptLine[]; reset(): void };

function isNotFound(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

// Only whole lines are parsed; an incomplete last line waits in `pending` for its newline.
function createChunkParser(): ChunkParser {
  let pending: Buffer = Buffer.alloc(0);
  const feed = (chunk: Buffer): TranscriptLine[] => {
    const data = Buffer.concat([pending, chunk]);
    const end = data.lastIndexOf(NEWLINE) + 1;
    pending = data.subarray(end);
    return parseLines(splitLines(data.subarray(0, end).toString("utf8")));
  };
  const reset = (): void => {
    pending = Buffer.alloc(0);
  };
  return { feed, reset };
}

/** `identity`: device and inode of the file the lines came from (feed/appendReader.ts), null while there is none. */
type Follower = { lines: TranscriptLine[]; offset: number; parser: ChunkParser; identity: string | null };

// The old lines belong to a file that is gone: a new list, so a reader holding the old one sees the start over.
function startOver(follower: Follower): void {
  follower.lines = [];
  follower.offset = 0;
  follower.parser.reset();
}

function readNew(path: string, size: number, follower: Follower, chunkBytes: number): TranscriptLine[] {
  const fresh: TranscriptLine[] = [];
  while (follower.offset < size) {
    const chunk = readByteRange(path, follower.offset, Math.min(size, follower.offset + chunkBytes));
    if (chunk.length === 0) break;
    follower.offset += chunk.length;
    for (const line of follower.parser.feed(chunk)) {
      follower.lines.push(line);
      fresh.push(line);
    }
  }
  return fresh;
}

// One poll: a shrunk, deleted or replaced file starts over, a grown one yields only the appended lines. A start over
// is always told (#287), also when it left no line: the consumer must drop the rows of the old file.
function pollOnce(deps: TailerDeps, follower: Follower): void {
  const stats = statsOf(deps.path);
  // Nothing read yet is nothing to drop: a file that is born does not start over.
  const restarted = follower.offset > 0 && startsOver(stats, follower.offset, follower.identity);
  follower.identity = stats.identity;
  if (restarted) startOver(follower);
  const read = stats.size === follower.offset ? { lines: [], gone: false } : readNewUnlessGone(deps.path, stats.size, follower, deps.chunkBytes ?? READ_CHUNK_BYTES);
  if (read.lines.length > 0 || restarted || read.gone) deps.onLines(read.lines);
}

// The file can be deleted between the size check and the read (a chat removed, a test folder cleaned up). That is
// the "deleted" case above, not an error: start over. `gone`: lines were dropped that way.
function readNewUnlessGone(path: string, size: number, follower: Follower, chunkBytes: number): { lines: TranscriptLine[]; gone: boolean } {
  try {
    return { lines: readNew(path, size, follower, chunkBytes), gone: false };
  } catch (error) {
    if (!isNotFound(error)) throw error;
    const gone = follower.offset > 0;
    startOver(follower);
    follower.identity = null;
    return { lines: [], gone };
  }
}

type FileWatch = { arm(): void; close(): void };

// The OS tells us about an append at once; the interval stays as the safety net and re-arms a watch that
// could not start (file not there yet) or ended (file replaced or deleted).
function watchFile(path: string, onChange: () => void): FileWatch {
  let watcher: FSWatcher | null = null;
  const drop = (): void => {
    watcher?.close();
    watcher = null;
  };
  const arm = (): void => {
    if (watcher !== null) return;
    try {
      const created = watch(path, (event) => {
        onChange();
        if (event === "rename") drop();
      });
      created.on("error", drop);
      watcher = created;
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
  };
  return { arm, close: drop };
}

type Guard = (step: "watch" | "poll", work: () => void) => void;

// The watch and the timer call in from outside any caller: a throw there would end the daemon (#286). A failure is
// logged and the follower keeps its last good state, to try again on the next tick. A failure that lasts (a folder
// without search permission) is logged once per step, not on every tick; a good run of the step ends it.
function createGuard(log: Logger, path: string): Guard {
  const failing = new Map<string, string>();
  return (step, work) => {
    try {
      work();
      failing.delete(step);
    } catch (error) {
      const kind = (error instanceof Error ? errorCode(error) : undefined) ?? String(error);
      if (failing.get(step) !== kind) log.error("transcript_follow_failed", { path, step, error: String(error) });
      failing.set(step, kind);
    }
  };
}

export function createTailer(deps: TailerDeps): Tailer {
  const follower: Follower = { lines: [], offset: 0, parser: createChunkParser(), identity: null };
  const initial = statsOf(deps.path);
  follower.identity = initial.identity;
  if (initial.size > 0) readNew(deps.path, initial.size, follower, deps.chunkBytes ?? READ_CHUNK_BYTES);
  const poll = (): void => {
    pollOnce(deps, follower);
  };
  const guard = createGuard(deps.log ?? createLogger(stderrSink, () => new Date()), deps.path);
  const fileWatch = watchFile(deps.path, () => { guard("poll", poll); });
  const arm = (): void => {
    fileWatch.arm();
  };
  const tick = (): void => {
    guard("watch", arm);
    guard("poll", poll);
  };
  guard("watch", arm);
  const timer = setInterval(tick, deps.pollMs);
  return {
    lines: () => follower.lines,
    poll,
    close: (): void => {
      clearInterval(timer);
      fileWatch.close();
    },
  };
}
