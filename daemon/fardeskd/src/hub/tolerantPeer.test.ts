// A peer of a newer 4.x sends an agent id this hub has never heard of and a field it does not know: the hub's list,
// its machine answer and its stream hello all carry both on to the client (AA-0 of PLAN-AGENT-ADAPTERS).
import { createServer } from "node:http";
import type { Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntilAsync } from "../../test/support/env.js";
import { freePort } from "../../test/support/ports.js";
import { hubConfig } from "../../test/support/hubRig.js";
import { macosMachine, sessionSummaryFixtures } from "../contract/fixturesSessions.js";
import { createPeerCache } from "./cache.js";
import { readPeerEvent } from "./tolerantPeer.js";
import { ingest } from "./monitor.js";
import { createLogger } from "../core/log.js";

const FUTURE_SESSION = { ...sessionSummaryFixtures["working"], id: "sess_future1", agent: "future", futureField: { nested: true } };
const FUTURE_MACHINE = { ...macosMachine, os: "plan9", futureMachineField: [{ id: "future" }] };
// A session with a status this hub does not know: it is skipped and logged, the readable ones stay.
const UNREADABLE_SESSION = { ...sessionSummaryFixtures["working"], id: "sess_unreadable", status: "hovering" };
const FUTURE_ROW = { id: "row_future", kind: "hologram", text: "a kind this hub has never heard of", extra: { nested: [1] } };
const FUTURE_PAGE = { items: [FUTURE_ROW], nextBefore: null };
const UNREADABLE_PAGE = { items: "not a list", nextBefore: null, future: true };

let server: Server | null = null;
let sockets: WebSocketServer | null = null;
let hub: TestDaemon | null = null;

afterEach(async () => {
  await hub?.close();
  hub = null;
  for (const client of sockets?.clients ?? []) client.terminate();
  sockets?.close();
  await new Promise<void>((resolve) => { if (server === null) resolve(); else server.close(() => { resolve(); }); });
  server = null;
});

async function startFuturePeer(): Promise<string> {
  const port = await freePort();
  server = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.url === "/v1/machine") response.end(JSON.stringify(FUTURE_MACHINE));
    else if (request.url === "/v1/sessions") response.end(JSON.stringify([UNREADABLE_SESSION, FUTURE_SESSION]));
    else if (request.url?.startsWith("/v1/sessions/sess_future1/activity") === true) response.end(JSON.stringify(FUTURE_PAGE));
    else if (request.url?.startsWith("/v1/sessions/sess_odd/activity") === true) response.end(JSON.stringify(UNREADABLE_PAGE));
    else response.writeHead(404).end("{}");
  });
  sockets = new WebSocketServer({ server, path: "/v1/stream" });
  sockets.on("connection", (socket) => { socket.send(JSON.stringify({ type: "hello", machine: FUTURE_MACHINE, sessions: [UNREADABLE_SESSION, FUTURE_SESSION] })); });
  await new Promise<void>((resolve) => { server?.listen(port, "127.0.0.1", resolve); });
  return `http://127.0.0.1:${port}`;
}

describe("a peer of a newer 4.x behind this hub", () => {
  it("passes an unknown agent id and an unknown field through the cached list and the machine answer", async () => {
    hub = await startTestDaemon(await hubConfig(await startFuturePeer()));
    let listed: unknown[] = [];
    await waitUntilAsync(async () => {
      const response = await hub?.call("GET", "/m/Peer%20A/v1/sessions");
      listed = response?.status === 200 ? (response.json as unknown[]) : [];
      return listed.length === 1;
    });
    expect(listed).toEqual([FUTURE_SESSION]);
    const machine = await hub.call("GET", "/m/Peer%20A/v1/machine");
    expect(machine.json).toMatchObject({ name: macosMachine.name, futureMachineField: [{ id: "future" }] });
  });

  it("keeps a peer with an OS this hub does not know online, without an OS in the hub state", async () => {
    hub = await startTestDaemon(await hubConfig(await startFuturePeer()));
    const target = hub;
    await waitUntilAsync(async () => {
      const machines = (await target.call("GET", "/v1/hub")).json as { machines: { name: string; online: boolean }[] };
      return machines.machines.some((entry) => entry.name === "Peer A" && entry.online);
    });
    const state = (await hub.call("GET", "/v1/hub")).json as { machines: Record<string, unknown>[] };
    expect(state.machines.find((entry) => entry["name"] === "Peer A")).not.toHaveProperty("os");
  });

  it("passes an activity row of an unknown kind through the cached page, and a page it cannot read as it is", async () => {
    hub = await startTestDaemon(await hubConfig(await startFuturePeer()));
    const target = hub;
    // The cache answers (one readable session) only once the stream is live; the peer itself would list both.
    await waitUntilAsync(async () => ((await target.call("GET", "/m/Peer%20A/v1/sessions")).json as unknown[]).length === 1);
    const page = await hub.call("GET", "/m/Peer%20A/v1/sessions/sess_future1/activity");
    expect(page.status).toBe(200);
    expect(page.json).toEqual(FUTURE_PAGE);
    const odd = await hub.call("GET", "/m/Peer%20A/v1/sessions/sess_odd/activity");
    expect(odd.status).toBe(200);
    expect(odd.json).toEqual(UNREADABLE_PAGE);
  });
});

describe("readPeerEvent", () => {
  it("skips a session it cannot read in a hello and tells once, and keeps an activity row of an unknown kind", () => {
    const skipped: string[] = [];
    const hello = readPeerEvent({ type: "hello", machine: FUTURE_MACHINE, sessions: [UNREADABLE_SESSION, FUTURE_SESSION] }, (reason) => { skipped.push(reason); });
    expect(hello).toMatchObject({ type: "hello", sessions: [FUTURE_SESSION] });
    expect(skipped).toHaveLength(1);
    expect(readPeerEvent({ type: "activity", sessionId: "s", activity: FUTURE_ROW }, () => undefined)).toEqual({ type: "activity", sessionId: "s", activity: FUTURE_ROW });
    expect(readPeerEvent({ type: "session", session: UNREADABLE_SESSION }, () => undefined)).toBeNull();
  });
});

describe("ingest", () => {
  it("applies a session event with an unknown agent and field to the cache unchanged", () => {
    const cache = createPeerCache();
    const log = createLogger(() => undefined, (): Date => new Date());
    ingest(cache, new Set(), log, "peer")(JSON.stringify({ type: "session", session: FUTURE_SESSION }));
    expect(cache.sessions()).toEqual([FUTURE_SESSION]);
  });
});
