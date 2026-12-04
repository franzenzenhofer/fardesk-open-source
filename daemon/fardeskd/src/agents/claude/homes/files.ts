// Two small file readers every Claude file reader shares.
import { closeSync, openSync, readSync } from "node:fs";

/** The parsed JSON, or undefined when the text is not JSON (a file can be caught mid-write). */
export function parseJsonOrUndefined(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The bytes `from` (inclusive) to `to` (exclusive) of a file; fewer when the file is shorter. A missing file throws. */
export function readByteRange(path: string, from: number, to: number): Buffer {
  const buffer = Buffer.alloc(Math.max(0, to - from));
  const fd = openSync(path, "r");
  try {
    const bytesRead = readSync(fd, buffer, 0, buffer.length, from);
    return buffer.subarray(0, bytesRead);
  } finally {
    closeSync(fd);
  }
}
