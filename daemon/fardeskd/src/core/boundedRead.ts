// Every answer of another machine is read into memory with a cap (SEC-15 for the hub's forward, L-4 for the fleet calls):
// a member that answers with gigabytes, or never stops, costs at most the limit of that kind of answer.
import { FardeskError } from "./errors.js";

/** Small JSON answers: machine facts, ok and action results, error bodies, one failure record, the update result. */
export const PEER_JSON_BYTES = 1_000_000;
/** Lists and pages: a session list, an activity page, a folder search. The same cap as the hub's forward of such answers. */
export const MAX_ANSWER_BYTES = 16_000_000;

/** A stream read up to a cap: its bytes, or `over` (the bytes received when the cap was passed; the stream is cancelled). */
export type CappedRead = { bytes: Buffer<ArrayBuffer> } | { over: number };

type ChunkReader = Pick<ReadableStreamDefaultReader<Uint8Array>, "read" | "cancel">;

const rethrow = (error: unknown): never => {
  throw error;
};

/**
 * Reads a stream chunk by chunk and stops at the first chunk that passes `cap`: a request body (server/boundedBody.ts)
 * and an answer of another machine share this loop. `readFailed` turns a broken read into the caller's own error.
 */
export async function readCapped(reader: ChunkReader, cap: number, readFailed: (error: unknown, received: number) => never = rethrow): Promise<CappedRead> {
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read().catch((error: unknown) => readFailed(error, received));
    if (done) return { bytes: Buffer.concat(chunks) };
    received += value.byteLength;
    if (received > cap) {
      await reader.cancel();
      return { over: received };
    }
    chunks.push(value);
  }
}

/**
 * The body of `response`, or null when it is larger than `maxBytes` (the stream is cancelled at the cap).
 * A body that breaks off half way is the member going away like a failed request: `machine_offline`.
 */
export async function readBoundedAnswer(response: Response, maxBytes: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(response.headers.get("content-length") ?? "0") > maxBytes) {
    await response.body?.cancel();
    return null;
  }
  if (response.body === null) return new Uint8Array(0);
  try {
    const read = await readCapped(response.body.getReader(), maxBytes);
    return "bytes" in read ? read.bytes : null;
  } catch (error) {
    throw new FardeskError("machine_offline", `the answer broke off before its end: ${error instanceof Error ? error.message : "read failed"}`);
  }
}

const BYTES_PER_MB = 1_000_000;
const BYTES_PER_MIB = 1024 * 1024;

/**
 * "4096 bytes", "1 MB", "16 MB": a limit in the words of an error message. A binary limit (whole MiB, like the picture
 * limit of 2,097,152 bytes) reads in whole MB like the picture store and the apps say it ("2 MB"); a decimal one is
 * rounded to a tenth of a MB.
 */
export function limitWords(bytes: number): string {
  if (bytes >= BYTES_PER_MIB && bytes % BYTES_PER_MIB === 0) return `${bytes / BYTES_PER_MIB} MB`;
  return bytes >= BYTES_PER_MB ? `${Math.round(bytes / (BYTES_PER_MB / 10)) / 10} MB` : `${bytes} bytes`;
}

/** The body, or an `internal` error that names who answered and the limit: "peer X answered with more than 1 MB". */
export async function readPeerBytes(response: Response, maxBytes: number, who: string): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = await readBoundedAnswer(response, maxBytes);
  if (bytes === null) throw new FardeskError("internal", `${who} answered with more than ${limitWords(maxBytes)}`);
  return bytes;
}

export async function readPeerText(response: Response, maxBytes: number, who: string): Promise<string> {
  return Buffer.from(await readPeerBytes(response, maxBytes, who)).toString("utf8");
}

/** The parsed JSON of the body, or null when it is no JSON (the caller's schema then refuses it). Over the limit: the error above. */
export async function readPeerJson(response: Response, maxBytes: number, who: string): Promise<unknown> {
  const text = await readPeerText(response, maxBytes, who);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
