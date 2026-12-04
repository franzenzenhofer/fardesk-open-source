// An upload through the hub to a second test daemon: a large body, a slow body, and one the phone cuts off half way (#231).
import { request as httpRequest } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addIdleSession, hubConfig } from "../../test/support/hubRig.js";
import { TEST_TOKEN, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil, waitUntilAsync } from "../../test/support/env.js";
import { createLogger } from "../core/log.js";
import { readBoundedBody, UploadBrokeOff } from "../server/boundedBody.js";
import { REQUEST_TIMEOUT_MS } from "../server/listen.js";

const MB = 1_000_000;
let peer: TestDaemon;
let hub: TestDaemon;
let lines: Record<string, unknown>[];

beforeEach(async () => {
  lines = [];
  peer = await startTestDaemon({ name: "Peer A" });
  const log = createLogger((line) => { lines.push(JSON.parse(line) as Record<string, unknown>); }, () => new Date());
  hub = await startTestDaemon(await hubConfig(peer.url), { log });
});

afterEach(async () => {
  await hub.close();
  await peer.close();
});

async function liveSession(): Promise<string> {
  await waitUntilAsync(async () => (await hub.call("GET", "/m/Peer%20A/v1/machine")).status === 200);
  return addIdleSession(peer);
}

const uploadPath = (id: string): string => `/m/Peer%20A/v1/sessions/${id}/attachments`;
const headers = (length?: number): Record<string, string> => ({
  authorization: `Bearer ${TEST_TOKEN}`, "content-type": "image/png", ...(length === undefined ? {} : { "content-length": String(length) }),
});
const logged = (msg: string): Record<string, unknown>[] => lines.filter((line) => line.msg === msg);

describe("an attachment upload through the hub", () => {
  it("passes 15 MB to the other computer and logs nothing", async () => {
    const id = await liveSession();
    const response = await hub.fetch(uploadPath(id), { method: "POST", headers: headers(), body: Buffer.alloc(15 * MB, 7) });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { bytes: number }).bytes).toBe(15 * MB);
    expect([...logged("hub_forward_failed"), ...logged("request_failed")]).toEqual([]);
  });

  it("passes a body that trickles in over two seconds", async () => {
    const id = await liveSession();
    const chunks = 8;
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller): Promise<void> {
        if (sent === chunks) {
          controller.close();
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
        sent += 1;
        controller.enqueue(new Uint8Array(MB / 4));
      },
    });
    const init: RequestInit & { duplex: "half" } = { method: "POST", headers: headers(chunks * (MB / 4)), body: stream, duplex: "half" };
    expect((await hub.fetch(uploadPath(id), init)).status).toBe(200);
  });

  it("says how far an upload came that the phone cut off, as the link and not as an internal error", async () => {
    const id = await liveSession();
    const request = httpRequest(new URL(`${hub.url}${uploadPath(id)}`), { method: "POST", headers: headers(4 * MB) });
    request.on("error", () => undefined);
    request.write(Buffer.alloc(MB));
    await new Promise((resolve) => setTimeout(resolve, 300));
    request.destroy();
    await waitUntil(() => logged("upload_broke_off").length > 0);
    const [line] = logged("upload_broke_off");
    expect(line).toMatchObject({ level: "warn", path: `/m/Peer A/v1/sessions/${id}/attachments`, declared: 4 * MB, message: "aborted", code: "ECONNRESET" });
    expect(line?.received).toBeGreaterThan(0);
    expect(line?.ms).toBeGreaterThanOrEqual(0);
    expect([...logged("request_failed"), ...logged("hub_forward_failed")]).toEqual([]);
  });

  it("logs why a forward failed: the status, the body size and the time", async () => {
    const id = await liveSession();
    await peer.close();
    await waitUntilAsync(async () => (await hub.call("GET", "/m/Peer%20A/v1/machine")).status !== 200);
    const response = await hub.fetch(uploadPath(id), { method: "POST", headers: headers(), body: Buffer.alloc(MB) });
    expect(response.status).toBe(503);
    const line = logged("hub_forward_failed").find((entry) => entry.method === "POST");
    expect(line).toMatchObject({ peer: "Peer A", method: "POST", path: `/v1/sessions/${id}/attachments`, bytes: MB, status: 503, error: "FardeskError" });
    expect(String(line?.message)).toContain("Peer A");
    peer = await startTestDaemon({ name: "Peer A" });
  });

  it("gives a whole request 15 minutes to arrive, not Node's 5", () => {
    expect(hub.server.server.requestTimeout).toBe(REQUEST_TIMEOUT_MS);
    expect(REQUEST_TIMEOUT_MS).toBe(15 * 60_000);
  });
});

describe("a body that breaks off", () => {
  it("is an UploadBrokeOff with the bytes that came, not a bare Error", async () => {
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller): void {
        pulls += 1;
        if (pulls === 1) controller.enqueue(new Uint8Array(1000));
        else controller.error(Object.assign(new Error("aborted"), { code: "ECONNRESET" }));
      },
    });
    const request = new Request("http://daemon.invalid/upload", { method: "POST", headers: { "content-length": "5000" }, body, duplex: "half" });
    const failure = await readBoundedBody(request, MB).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(UploadBrokeOff);
    expect(failure).toMatchObject({ code: "invalid_request", received: 1000, declared: 5000 });
    expect((failure as Error).message).toMatch(/^the upload broke off after 1000 of 5000 bytes in \d+ ms \(aborted\)$/);
  });

  it("names an unknown length and a cause without words", async () => {
    const body = new ReadableStream<Uint8Array>({ pull(controller): void { controller.error("gone"); } });
    const request = new Request("http://daemon.invalid/upload", { method: "POST", body, duplex: "half" });
    const failure = await readBoundedBody(request, MB, false).catch((error: unknown) => error);
    expect((failure as Error).message).toMatch(/after 0 of unknown bytes in \d+ ms \(the stream ended\)$/);
  });
});
