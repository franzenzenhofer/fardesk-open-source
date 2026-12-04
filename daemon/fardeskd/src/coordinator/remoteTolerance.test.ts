// L18: a newer peer with values this daemon does not know stays reachable (a real local HTTP server plays the peer).
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { macosMachine, sessionSummaryFixtures } from "../contract/fixturesSessions.js";
import { createRemoteEndpoint } from "./remoteEndpoint.js";

let server: Server | null = null;

afterEach(async () => {
  const open = server;
  server = null;
  if (open !== null) await new Promise<void>((resolve) => { open.close(() => { resolve(); }); });
});

async function peerAnswering(routes: Record<string, unknown>): Promise<ReturnType<typeof createRemoteEndpoint>> {
  server = createServer((request, response) => {
    const body = routes[request.url ?? ""];
    response.writeHead(body === undefined ? 404 : 200, { "content-type": "application/json" }).end(JSON.stringify(body ?? { error: { code: "not_found", message: "no route" } }));
  });
  await new Promise<void>((resolve) => { server?.listen(0, "127.0.0.1", resolve); });
  const { port } = server.address() as AddressInfo;
  return createRemoteEndpoint({ name: "newer-peer", url: `http://127.0.0.1:${port}` }, "t".repeat(32));
}

describe("a peer that is newer than this daemon", () => {
  it("lists the sessions it can read and leaves out one with a status it does not know", async () => {
    const known = sessionSummaryFixtures["working"];
    const endpoint = await peerAnswering({ "/v1/sessions": [known, { ...known, id: "sess_new", status: "hibernating" }] });
    expect((await endpoint.sessions()).map((session) => session.id)).toEqual(["sess_7f3a91"]);
  });

  it("reads the machine facts although its os, its tailscale state and its agent capabilities are new", async () => {
    const facts = { ...macosMachine, os: "haiku-os", tailscale: { state: "teleporting" }, agents: [{ id: "robot", displayName: "Robot", capabilities: ["levitate"], version: null, homes: [] }], futureField: 1 };
    const endpoint = await peerAnswering({ "/v1/machine": facts });
    expect(await endpoint.machine()).toEqual({ name: "Studio Mac", version: "0.1.0", agents: [{ id: "robot", displayName: "Robot", capabilities: ["levitate"] }] });
  });
});
