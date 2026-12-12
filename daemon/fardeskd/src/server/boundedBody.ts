// Reads a request body into memory with a hard cap: a declared length is required, and the stream is cut off at the cap.
import { limitWords, readCapped } from "../core/boundedRead.js";
import { FardeskError } from "../core/errors.js";

const tooLarge = (maxBytes: number): FardeskError => new FardeskError("invalid_request", `request body is larger than ${limitWords(maxBytes)}`);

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

export async function readBoundedBody(request: Request, maxBytes: number, requireLength = true): Promise<Buffer<ArrayBuffer>> {
  const declared = requireLength || request.headers.has("content-length") ? declaredLength(request, maxBytes) : null;
  if (request.body === null && (declared ?? 0) === 0) return Buffer.alloc(0);
  if (request.body === null) throw new FardeskError("invalid_request", "the request is shorter than its content-length");
  const startedAt = Date.now();
  const brokeOff = (error: unknown, received: number): never => {
    throw new UploadBrokeOff({ received, declared, ms: Date.now() - startedAt }, error);
  };
  const read = await readCapped(request.body.getReader(), declared ?? maxBytes, brokeOff);
  if ("over" in read) throw read.over > maxBytes ? tooLarge(maxBytes) : new FardeskError("invalid_request", "the upload is longer than its content-length");
  if (declared !== null && read.bytes.byteLength !== declared) throw new FardeskError("invalid_request", "the upload is shorter than its content-length");
  return read.bytes;
}
