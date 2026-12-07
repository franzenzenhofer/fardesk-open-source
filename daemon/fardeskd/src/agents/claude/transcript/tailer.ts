// Follows one transcript file: reads it once (in bounded pieces), then only the appended bytes on every poll.
import { statSync, watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import { createParseStats, parseLine } from "./lineSchema.js";
import type { ParseStats, TranscriptLine } from "./lineTypes.js";
import { splitLines } from "../../../feed/text.js";
import { readByteRange } from "../homes/files.js";

const NEWLINE = 0x0a;
/** The most read into memory at once: the first read of a very large transcript comes in pieces of this size. */
export const READ_CHUNK_BYTES = 4_000_000;

/** `chunkBytes`: the most read at once (a test makes it small). */
export type TailerDeps = { path: string; pollMs: number; onLines(lines: TranscriptLine[]): void; chunkBytes?: number };
export type Tailer = {
  lines(): TranscriptLine[];
  stats(): ParseStats;
  poll(): void;
  close(): void;
};

type ChunkParser = { feed(chunk: Buffer): TranscriptLine[]; reset(): void };

function isNotFound(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function fileSize(path: string): number {
  try {
    return statSync(path).size;
  } catch (error) {
    if (isNotFound(error)) return 0;
    throw error;
  }
}

// Only whole lines are parsed; an incomplete last line waits in `pending` for its newline.
function createChunkParser(stats: ParseStats): ChunkParser {
  let pending: Buffer = Buffer.alloc(0);
  const feed = (chunk: Buffer): TranscriptLine[] => {
    const data = Buffer.concat([pending, chunk]);
    const end = data.lastIndexOf(NEWLINE) + 1;
    pending = data.subarray(end);
    return splitLines(data.subarray(0, end).toString("utf8")).flatMap((raw) => {
      const line = parseLine(raw, stats);
      return line === null ? [] : [line];
    });
  };
  const reset = (): void => {
    pending = Buffer.alloc(0);
  };
  return { feed, reset };
}

type Follower = { lines: TranscriptLine[]; offset: number; parser: ChunkParser };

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

// One poll: a shrunk or deleted file starts over, a grown one yields only the appended lines.
function pollOnce(deps: TailerDeps, follower: Follower): void {
  const size = fileSize(deps.path);
  if (size < follower.offset) {
    follower.lines = [];
    follower.offset = 0;
    follower.parser.reset();
  }
  if (size === follower.offset) return;
  const lines = readNewUnlessGone(deps.path, size, follower, deps.chunkBytes ?? READ_CHUNK_BYTES);
  if (lines.length > 0) deps.onLines(lines);
}

// The file can be deleted between the size check and the read (a chat removed, a test folder cleaned up). That is
// the "deleted" case above, not an error: start over. Thrown from a watch callback it would end the daemon.
function readNewUnlessGone(path: string, size: number, follower: Follower, chunkBytes: number): TranscriptLine[] {
  try {
    return readNew(path, size, follower, chunkBytes);
  } catch (error) {
    if (!isNotFound(error)) throw error;
    follower.lines = [];
    follower.offset = 0;
    follower.parser.reset();
    return [];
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

export function createTailer(deps: TailerDeps): Tailer {
  const stats = createParseStats();
  const follower: Follower = { lines: [], offset: 0, parser: createChunkParser(stats) };
  const initialSize = fileSize(deps.path);
  if (initialSize > 0) readNew(deps.path, initialSize, follower, deps.chunkBytes ?? READ_CHUNK_BYTES);
  const poll = (): void => {
    pollOnce(deps, follower);
  };
  const fileWatch = watchFile(deps.path, poll);
  fileWatch.arm();
  const timer = setInterval(() => {
    fileWatch.arm();
    poll();
  }, deps.pollMs);
  return {
    lines: () => follower.lines,
    stats: () => stats,
    poll,
    close: (): void => {
      clearInterval(timer);
      fileWatch.close();
    },
  };
}
