// Reads a growing JSON-lines file: the whole file on the first call, then only the appended bytes. Only complete
// lines are returned; a half-written last line waits for its newline. A file that shrank, vanished or was replaced by
// another file (a new device and inode, also at the same or a larger size) starts over.
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { errorCode } from "../core/processes.js";

const NEWLINE = 0x0a;
const CHUNK_BYTES = 4_000_000;

export type AppendRead = {
  /** The complete lines that are new since the last call. */
  lines: string[];
  /** The file is smaller than before (or was replaced): `lines` is the whole file again and the fold must start over. */
  restarted: boolean;
  /** When the file was last written; null when it is not there. */
  mtimeMs: number | null;
};

export type AppendReader = { read(): AppendRead };

/** `identity`: device and inode, which tell a replaced file from a grown one; null when it is not there. */
export type FileStats = { size: number; mtimeMs: number | null; identity: string | null };

export function statsOf(path: string): FileStats {
  try {
    const { size, mtimeMs, dev, ino } = statSync(path);
    return { size, mtimeMs, identity: `${dev}:${ino}` };
  } catch (error) {
    if (errorCode(error) === "ENOENT") return { size: 0, mtimeMs: null, identity: null };
    throw error;
  }
}

/** The read must start over: the file shrank, or another file now has its name. A file that is born is not a restart. */
export function startsOver(stats: FileStats, offset: number, known: string | null): boolean {
  return stats.size < offset || (known !== null && stats.identity !== null && stats.identity !== known);
}

export function readRange(path: string, from: number, to: number): Buffer {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(to - from);
    const bytesRead = readSync(fd, buffer, 0, buffer.length, from);
    return buffer.subarray(0, bytesRead);
  } finally {
    closeSync(fd);
  }
}

/**
 * `chunkBytes`: the most read into memory at once (a test makes it small). `readChunk`: reads one byte range of the file
 * (a test passes one that changes the file between chunks).
 */
export function createAppendReader(path: string, chunkBytes: number = CHUNK_BYTES, readChunk: typeof readRange = readRange): AppendReader {
  type Position = { offset: number; pending: Buffer; identity: string | null };
  let position: Position = { offset: 0, pending: Buffer.alloc(0), identity: null };
  // Works on a copy of the position: a chunk that fails to read throws before anything is kept, so the next call reads
  // the lines of the earlier chunks again instead of losing them (DSV-7).
  const next = (start: Position, size: number): { lines: string[]; end: Position } => {
    const lines: string[] = [];
    let { offset, pending } = start;
    for (let from = offset; from < size; from += chunkBytes) {
      const chunk = readChunk(path, from, Math.min(size, from + chunkBytes));
      offset = from + chunk.length;
      const data = Buffer.concat([pending, chunk]);
      const end = data.lastIndexOf(NEWLINE) + 1;
      pending = data.subarray(end);
      for (const line of data.subarray(0, end).toString("utf8").split("\n")) if (line !== "") lines.push(line);
    }
    return { lines, end: { offset, pending, identity: start.identity } };
  };
  return {
    read(): AppendRead {
      const stats = statsOf(path);
      const restarted = startsOver(stats, position.offset, position.identity);
      const start = restarted ? { offset: 0, pending: Buffer.alloc(0), identity: stats.identity } : { ...position, identity: stats.identity };
      const { lines, end } = next(start, stats.size);
      position = end;
      return { lines, restarted, mtimeMs: stats.mtimeMs };
    },
  };
}
