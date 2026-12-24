import { Agent, request as httpRequest } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { startTestDaemon } from "../../test/support/daemon.js";
import { freePort } from "../../test/support/ports.js";
import { createLogger } from "../core/log.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { createApp } from "./app.js";
import { KEEP_ALIVE_TIMEOUT_MS, startServer } from "./listen.js";

let daemon: TestDaemon;

afterEach(async () => {
  await daemon.close();
});

describe("startServer", () => {
  it("listens on exactly the given address and never on all interfaces", async () => {
    daemon = await startTestDaemon();
    const bound = daemon.server.server.address();
    expect(bound).toMatchObject({ address: "127.0.0.1", family: "IPv4", port: daemon.config.bind.port });
    expect(daemon.server.address).toBe("127.0.0.1");
    expect(daemon.server.port).toBe(daemon.config.bind.port);
  });

  it("serves plain HTTP", async () => {
    daemon = await startTestDaemon();
    const response = await daemon.fetch("/v1/machine", { headers: { authorization: `Bearer ${daemon.config.token}` } });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ name: "test-mac" });
  });

  it("keeps a connection alive long enough for a 5 s probe and counts two requests as one connection", async () => {
    daemon = await startTestDaemon();
    const { server } = daemon.server;
    expect(server.keepAliveTimeout).toBe(KEEP_ALIVE_TIMEOUT_MS);
    expect(server.headersTimeout).toBeGreaterThan(server.keepAliveTimeout);
    let connections = 0;
    server.on("connection", () => { connections += 1; });
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    const get = async (): Promise<number> =>
      new Promise((resolve, reject) => {
        const request = httpRequest({ agent, host: "127.0.0.1", port: daemon.server.port, path: "/v1/machine", headers: { authorization: `Bearer ${daemon.config.token}` } }, (response) => {
          response.resume();
          response.on("end", () => { resolve(response.statusCode ?? 0); });
        });
        request.on("error", reject);
        request.end();
      });
    expect(await get()).toBe(200);
    expect(await get()).toBe(200);
    agent.destroy();
    expect(connections).toBe(1);
  });

  it("rejects when the port is taken", async () => {
    daemon = await startTestDaemon();
    const options = { address: "127.0.0.1", port: daemon.server.port, pingMs: 1000 };
    await expect(startServer(createApp(daemon.services), options, daemon.services.bus, daemon.services)).rejects.toThrow(/EADDRINUSE/);
  });

  it("logs a server error after the start instead of letting the start's handler swallow it", async () => {
    daemon = await startTestDaemon();
    const lines: string[] = [];
    const log = createLogger((line) => lines.push(line), () => new Date("2026-12-10T08:00:00.000Z"));
    const options = { address: "127.0.0.1", port: await freePort(), pingMs: 1000, log };
    const running = await startServer(createApp(daemon.services), options, daemon.services.bus, daemon.services);
    running.server.emit("error", new Error("accept failed"));
    await running.close();
    expect(lines).toEqual([expect.stringContaining('"msg":"server_error"') as string]);
    expect(lines[0]).toContain("accept failed");
  });
});
