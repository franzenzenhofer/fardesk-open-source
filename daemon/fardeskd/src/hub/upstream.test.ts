import { createServer } from "node:http";
import type { Duplex } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { sleep, waitUntil } from "../../test/support/env.js";
import { freePort } from "../../test/support/ports.js";
import { MISSED_PONGS_TOLERATED } from "../core/heartbeat.js";
import { RECONNECT_FIRST_MS, openUpstream } from "./upstream.js";
import type { Upstream } from "./upstream.js";

const PING_MS = 40;
const HANDSHAKE_MS = 200;
const SLACK_MS = 1000;
// Three unanswered pings are tolerated; the fourth tick ends the socket.
const PERIODS_ALLOWED = MISSED_PONGS_TOLERATED + 3;

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

async function startPeer(autoPong: boolean): Promise<{ port: number; server: WebSocketServer }> {
  const port = await freePort();
  const server = new WebSocketServer({ host: "127.0.0.1", port, autoPong });
  await new Promise<void>((resolve) => { server.once("listening", () => { resolve(); }); });
  cleanups.push(() => {
    for (const client of server.clients) client.terminate();
    server.close();
  });
  return { port, server };
}

function connectTo(port: number): { upstream: Upstream; live: boolean[] } {
  const live: boolean[] = [];
  const upstream = openUpstream({ baseUrl: `http://127.0.0.1:${port}`, token: "t", pingMs: PING_MS, onMessage: () => undefined, onLive: (isLive) => { live.push(isLive); } });
  cleanups.push(() => { upstream.close(); });
  return { upstream, live };
}

describe("upstream heartbeat", () => {
  it("drops a peer that stays silent for more than two missed pongs", async () => {
    const { port } = await startPeer(false);
    const { live } = connectTo(port);
    await waitUntil(() => live.includes(true));
    const openedAt = performance.now();
    await waitUntil(() => live.includes(false));
    const droppedAfterMs = performance.now() - openedAt;
    expect(droppedAfterMs).toBeLessThan(PING_MS * PERIODS_ALLOWED);
  });

  // #302: a member that takes the connection but never answers the upgrade left the hub without a live stream for good.
  it("gives up on an upgrade that is never answered and connects again with the usual backoff", async () => {
    const port = await freePort();
    const stalled: Duplex[] = [];
    const server = createServer();
    const sockets = new WebSocketServer({ noServer: true });
    server.on("upgrade", (request, socket, head) => {
      if (stalled.length === 0) {
        stalled.push(socket);
        return;
      }
      sockets.handleUpgrade(request, socket, head, (ws) => { ws.send("event"); });
    });
    await new Promise<void>((resolve) => { server.listen(port, "127.0.0.1", resolve); });
    cleanups.push(() => {
      for (const socket of stalled) socket.destroy();
      for (const client of sockets.clients) client.terminate();
      server.closeAllConnections();
      server.close();
    });
    const messages: string[] = [];
    const upstream = openUpstream({ baseUrl: `http://127.0.0.1:${port}`, token: "t", handshakeMs: HANDSHAKE_MS, onMessage: (raw) => { messages.push(raw); }, onLive: () => undefined });
    cleanups.push(() => { upstream.close(); });
    await waitUntil(() => messages.includes("event"), HANDSHAKE_MS + RECONNECT_FIRST_MS + SLACK_MS);
    expect(stalled).toHaveLength(1);
  });

  it("keeps a peer that answers", async () => {
    const { port } = await startPeer(true);
    const { live } = connectTo(port);
    await waitUntil(() => live.includes(true));
    await sleep(PING_MS * PERIODS_ALLOWED * 2);
    expect(live).toEqual([true]);
  });
});
