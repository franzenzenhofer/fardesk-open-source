import { describe, expect, it } from "vitest";
import { FardeskError } from "../core/errors.js";
import { readBoundedBody } from "./boundedBody.js";

const MIB = 1024 * 1024;

const upload = (body: Uint8Array, length: number = body.byteLength): Request =>
  new Request("http://daemon.invalid/upload", { method: "POST", headers: { "content-length": String(length) }, body, duplex: "half" });

async function failureOf(request: Request, maxBytes: number): Promise<FardeskError> {
  const failure = await readBoundedBody(request, maxBytes).catch((error: unknown) => error);
  if (!(failure instanceof FardeskError)) throw new Error(`expected a FardeskError, got ${String(failure)}`);
  return failure;
}

describe("readBoundedBody", () => {
  it("words a binary limit the way the picture store does: 2,097,152 bytes are 2 MB", async () => {
    const declared = await failureOf(upload(new Uint8Array(1), 2 * MIB + 1), 2 * MIB);
    expect(declared).toMatchObject({ code: "invalid_request", message: "request body is larger than 2 MB" });
  });

  it("words a decimal limit in whole megabytes, as before", async () => {
    expect((await failureOf(upload(new Uint8Array(1), 20_000_001), 20_000_000)).message).toBe("request body is larger than 20 MB");
    expect((await failureOf(upload(new Uint8Array(1), 1_000_001), 1_000_000)).message).toBe("request body is larger than 1 MB");
  });

  it("cuts a body off at its declared length and at the limit, and refuses a short one", async () => {
    expect((await failureOf(upload(new Uint8Array(20), 10), 100)).message).toBe("the upload is longer than its content-length");
    const shortBody = upload(new Uint8Array(5), 10);
    expect((await failureOf(shortBody, 100)).message).toBe("the upload is shorter than its content-length");
    const whole = await readBoundedBody(upload(new Uint8Array([1, 2, 3])), 100);
    expect([...whole]).toEqual([1, 2, 3]);
  });

  it("reads a body without a declared length up to the limit when the length is not required", async () => {
    const open = (size: number): Request => new Request("http://daemon.invalid/upload", { method: "POST", body: new ReadableStream<Uint8Array>({ start(controller): void { controller.enqueue(new Uint8Array(size)); controller.close(); } }), duplex: "half" });
    expect((await readBoundedBody(open(10), 10, false)).byteLength).toBe(10);
    const over = await readBoundedBody(open(11), 10, false).catch((error: unknown) => error);
    expect(over).toMatchObject({ code: "invalid_request", message: "request body is larger than 10 bytes" });
  });
});
