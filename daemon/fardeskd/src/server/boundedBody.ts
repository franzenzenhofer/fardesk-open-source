// Reads a request body into memory with a hard cap: a declared length is required, and the stream is cut off at the cap.
import type { ReadableStreamDefaultReader, ReadableStreamReadResult } from "node:stream/web";
import { FardeskError } from "../core/errors.js";

const BYTES_PER_MB = 1_000_000;

const tooLarge = (maxBytes: number): FardeskError => new FardeskError("invalid_request", `request body is larger than ${maxBytes / BYTES_PER_MB} MB`);

/**
 * The sender stopped half way: the phone lost its link, went to the background, or the listener's request deadline ran
 * out. Not a fault of this machine, so not an internal error: it says how far the body came and how long it took (#231).
 */
export class UploadBrokeOff extends FardeskError {
  readonly received: number;
  readonly declared: number | null;
  readonly ms: number;

  constructor(progress: { received: number; declared: number | null; ms: number }, cause: unknown) {
    const reason = cause instanceof Error && cause.message !== "" ? cause.message : "the stream ended";
    super("invalid_request", `the upload broke off after ${progress.received} of ${progress.declared ?? "unknown"} bytes in ${progress.ms} ms (${reason})`);
    this.name = "UploadBrokeOff";
    this.received = progress.received;
    this.declared = progress.declared;
    this.ms = progress.ms;
    this.cause = cause;
  }
}

function declaredLength(request: Request, maxBytes: number): number {
  const header = request.headers.get("content-length");
  const declared = header === null ? Number.NaN : Number(header);
  if (!Number.isInteger(declared) || declared < 0) throw new FardeskError("invalid_request", "the upload needs a content-length header");
  if (declared > maxBytes) throw tooLarge(maxBytes);
  return declared;
}

export const MAX_JSON_BYTES = 1_000_000;

type Chunk = ReadableStreamReadResult<Uint8Array>;

async function readChunk(reader: ReadableStreamDefaultReader<Uint8Array>, progress: { received: number; declared: number | null; startedAt: number }): Promise<Chunk> {
  try {
    return await reader.read();
  } catch (error) {
    throw new UploadBrokeOff({ received: progress.received, declared: progress.declared, ms: Date.now() - progress.startedAt }, error);
  }
}

export async function readBoundedBody(request: Request, maxBytes: number, requireLength = true): Promise<Buffer<ArrayBuffer>> {
  const declared = requireLength || request.headers.has("content-length") ? declaredLength(request, maxBytes) : null;
  if (request.body === null && (declared ?? 0) === 0) return Buffer.alloc(0);
  if (request.body === null) throw new FardeskError("invalid_request", "the request is shorter than its content-length");
  const reader = request.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
  const chunks: Uint8Array[] = [];
  const progress = { received: 0, declared, startedAt: Date.now() };
  for (;;) {
    const { done, value } = await readChunk(reader, progress);
    if (done) break;
    progress.received += value.byteLength;
    if (progress.received > (declared ?? maxBytes)) {
      await reader.cancel();
      throw progress.received > maxBytes ? tooLarge(maxBytes) : new FardeskError("invalid_request", "the upload is longer than its content-length");
    }
    chunks.push(value);
  }
  if (declared !== null && progress.received !== declared) throw new FardeskError("invalid_request", "the upload is shorter than its content-length");
  return Buffer.concat(chunks);
}
