// L-4: every fleet call reads a peer's answer with a limit for its kind; an answer over it is a plain error, never memory
// without end. A real local HTTP server plays a member that answers with too much.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { closeAfterEach } from "../../test/support/closeAfterEach.js";
import { MAX_ANSWER_BYTES, PEER_JSON_BYTES } from "../core/boundedRead.js";
import { createPeerCache } from "../hub/cache.js";
import { serveFromCache } from "../hub/cached.js";
import type { PeerMonitor } from "../hub/monitor.js";
import { probePeer } from "../hub/probe.js";
import { MAX_SIGNATURE_BYTES } from "../update/signature.js";
import { MAX_UPDATE_PACKAGE_BYTES } from "../update/updater.js";
import { createRemoteEndpoint } from "./remoteEndpoint.js";

const closeLater = closeAfterEach();

type Answer = { status?: number; body: string | Buffer };

/** A JSON text of about `bytes` bytes that every schema here would accept, but for its size. */
const padded = (fields: Record<string, unknown>, bytes: number): string => JSON.stringify({ ...fields, padding: "x".repeat(bytes) });

async function memberAnswering(routes: Record<string, Answer>): Promise<string> {
  const member = createServer((request, response) => {
    const answer = routes[(request.url ?? "").split("?")[0] ?? ""];
    if (answer === undefined) {
      response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: "not_found", message: "no route" } }));
      return;
    }
    response.writeHead(answer.status ?? 200, { "content-type": "application/json" }).end(answer.body);
  });
  closeLater(() => {
    member.closeAllConnections();
    member.close();
  });
  await new Promise<void>((resolve) => { member.listen(0, "127.0.0.1", resolve); });
  return `http://127.0.0.1:${(member.address() as AddressInfo).port}`;
}

const token = (): string => "t".repeat(32);
const endpointOf = (url: string): ReturnType<typeof createRemoteEndpoint> => createRemoteEndpoint({ name: "member", url }, token());
const facts = { name: "member", version: "4.0.0" };

describe("the coordinator's calls to a member read a bounded answer", () => {
  it("refuses machine facts over 1 MB with a plain message", async () => {
    const url = await memberAnswering({ "/v1/machine": { body: padded(facts, PEER_JSON_BYTES) } });
    await expect(endpointOf(url).machine()).rejects.toThrow("peer member answered with more than 1 MB");
  });

  it("refuses a failure record over 1 MB", async () => {
    const url = await memberAnswering({ "/v1/failures/f-0123456789abcdef": { body: padded({ id: "f-0123456789abcdef" }, PEER_JSON_BYTES) } });
    await expect(endpointOf(url).failure("f-0123456789abcdef")).rejects.toThrow("peer member answered with more than 1 MB");
  });

  it("refuses an error answer over 1 MB instead of reading it whole", async () => {
    const url = await memberAnswering({ "/v1/sessions/s1/stop": { status: 500, body: padded({ error: { code: "internal", message: "x" } }, PEER_JSON_BYTES) } });
    await expect(endpointOf(url).stop("s1")).rejects.toThrow("peer member answered with more than 1 MB");
  });

  it("reads a session list up to the page limit and refuses one over it", async () => {
    const url = await memberAnswering({ "/v1/sessions": { body: `[${"0,".repeat(MAX_ANSWER_BYTES / 2)}0]` } });
    await expect(endpointOf(url).sessions()).rejects.toThrow("peer member answered with more than 16 MB");
  });

  it("refuses a signature document over 4096 bytes", async () => {
    const url = await memberAnswering({ "/v1/update/signature": { body: "s".repeat(MAX_SIGNATURE_BYTES + 1) } });
    await expect(endpointOf(url).updateSignature()).rejects.toThrow(`peer member answered with more than ${MAX_SIGNATURE_BYTES} bytes`);
  });

  it("refuses a release package over its own limit", async () => {
    const url = await memberAnswering({ "/v1/update/package": { body: Buffer.alloc(MAX_UPDATE_PACKAGE_BYTES + 1) } });
    await expect(endpointOf(url).updatePackage()).rejects.toThrow("peer member answered with more than 20 MB");
  });

  it("still reads ordinary answers", async () => {
    const url = await memberAnswering({ "/v1/machine": { body: JSON.stringify(facts) }, "/v1/update/package": { body: Buffer.from([1, 2, 3]) } });
    expect(await endpointOf(url).machine()).toEqual(facts);
    expect([...await endpointOf(url).updatePackage()]).toEqual([1, 2, 3]);
    expect(await endpointOf(url).updateSignature()).toBeNull();
  });
});

describe("the hub's own reads of a member read a bounded answer", () => {
  it("counts a probe answer over 1 MB as a member it cannot read", async () => {
    const url = await memberAnswering({ "/v1/machine": { body: padded(facts, PEER_JSON_BYTES) } });
    const result = await probePeer({ name: "member", baseUrl: url, token: token() });
    expect(result).toMatchObject({ online: false, reason: "unknown", detail: "member answered with more than 1 MB" });
  });

  it("refuses an activity page over the page limit", async () => {
    const big = new Response("x".repeat(MAX_ANSWER_BYTES + 1));
    const peer = { name: "member", streamLive: () => true, cache: createPeerCache(), call: async () => Promise.resolve(big) } as unknown as PeerMonitor;
    await expect(serveFromCache(peer, "/v1/sessions/s1/activity", new URLSearchParams(), { default: 50, max: 200 })).rejects.toThrow("member answered with more than 16 MB");
  });
});
