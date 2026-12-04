// Reads a growing JSON-lines file: the whole file on the first call, then only the appended bytes. Only complete
// lines are returned; a half-written last line waits for its newline. A file that shrank or vanished starts over.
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

export type FileStats = { size: number; mtimeMs: number | null };

export function statsOf(path: string): FileStats {
  try {
    const { size, mtimeMs } = statSync(path);
    return { size, mtimeMs };
  } catch (error) {
    if (errorCode(error) === "ENOENT") return { size: 0, mtimeMs: null };
    throw error;
  }
}

function readRange(path: string, from: number, to: number): Buffer {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(to - from);
    const bytesRead = readSync(fd, buffer, 0, buffer.length, from);
    return buffer.subarray(0, bytesRead);
  } finally {
    closeSync(fd);
  }
}

/** `chunkBytes`: the most read into memory at once (a test makes it small). */
export function createAppendReader(path: string, chunkBytes: number = CHUNK_BYTES): AppendReader {
  let offset = 0;
  let pending: Buffer = Buffer.alloc(0);
  const next = (size: number): string[] => {
    const lines: string[] = [];
    for (let from = offset; from < size; from += chunkBytes) {
      const chunk = readRange(path, from, Math.min(size, from + chunkBytes));
      offset = from + chunk.length;
      const data = Buffer.concat([pending, chunk]);
      const end = data.lastIndexOf(NEWLINE) + 1;
      pending = data.subarray(end);
      for (const line of data.subarray(0, end).toString("utf8").split("\n")) if (line !== "") lines.push(line);
    }
    return lines;
  };
  return {
    read(): AppendRead {
      const { size, mtimeMs } = statsOf(path);
      const restarted = size < offset;
      if (restarted) {
        offset = 0;
        pending = Buffer.alloc(0);
      }
      return { lines: next(size), restarted, mtimeMs };
    },
  };
}
