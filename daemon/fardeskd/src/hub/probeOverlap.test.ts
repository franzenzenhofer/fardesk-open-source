// A probe must never start while the previous one is still in flight, even when the peer answers slowly.
import { createServer } from "node:http";
import type { Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { waitUntil } from "../../test/support/env.js";
import { createLogger } from "../core/log.js";
import { createPeerMonitor } from "./monitor.js";
import type { PeerMonitor } from "./monitor.js";
import { PROBE_TIMEOUT_MS } from "./probe.js";

const ANSWER_DELAY_MS = 250;
const PROBE_EVERY_MS = 20;

let server: Server | null = null;
let monitor: PeerMonitor | null = null;

afterEach(async () => {
  monitor?.close();
  monitor = null;
  if (server !== null) await new Promise<void>((resolve) => { server?.close(() => { resolve(); }); server?.closeAllConnections(); });
  server = null;
});

describe("peer probe", () => {
  it("waits 10 s for an answer", () => {
    expect(PROBE_TIMEOUT_MS).toBe(10_000);
  });

  it("never has two probes in flight at once, however short the interval", async () => {
    let inFlight = 0;
    let highest = 0;
    let probes = 0;
    server = createServer((request, response) => {
      if (request.url !== "/v1/machine") {
        response.writeHead(404).end();
        return;
      }
      probes += 1;
      inFlight += 1;
      highest = Math.max(highest, inFlight);
      setTimeout(() => {
        inFlight -= 1;
        response.writeHead(500).end();
      }, ANSWER_DELAY_MS);
    });
    await new Promise<void>((resolve) => { server?.listen(0, "127.0.0.1", resolve); });
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("no port");
    monitor = createPeerMonitor({ name: "slow", url: `http://127.0.0.1:${address.port}`, token: "t", probeMs: PROBE_EVERY_MS, log: createLogger(() => undefined, () => new Date()) });
    await waitUntil(() => probes >= 3);
    expect(highest).toBe(1);
  });
});
