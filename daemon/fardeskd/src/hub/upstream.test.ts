import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { freePort, sleep, waitUntil } from "../../test/support/env.js";
import { MISSED_PONGS_TOLERATED } from "../core/heartbeat.js";
import { openUpstream } from "./upstream.js";
import type { Upstream } from "./upstream.js";

const PING_MS = 40;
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

  it("keeps a peer that answers", async () => {
    const { port } = await startPeer(true);
    const { live } = connectTo(port);
    await waitUntil(() => live.includes(true));
    await sleep(PING_MS * PERIODS_ALLOWED * 2);
    expect(live).toEqual([true]);
  });
});
