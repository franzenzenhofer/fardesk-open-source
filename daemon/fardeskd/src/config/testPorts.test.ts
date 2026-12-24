// The ports tests give to servers (test/support/ports.ts): never one another test process or the system can hand out.
import { createServer } from "node:net";
import { describe, expect, it } from "vitest";
import { freePort } from "../../test/support/ports.js";

const FIRST_PORT_OF_THE_SYSTEM = 49_152;
const PORTS_PER_PROCESS = 100;

const blockOf = (port: number): number => Math.floor(port / PORTS_PER_PROCESS);

describe("freePort", () => {
  it("gives ports of one block, below the ones the system hands out, and none twice in a row", async () => {
    const ports = await Promise.all(Array.from({ length: 20 }, async () => freePort()));
    expect(new Set(ports).size).toBe(ports.length);
    expect(new Set(ports.map(blockOf)).size).toBe(1);
    expect(Math.max(...ports)).toBeLessThan(FIRST_PORT_OF_THE_SYSTEM);
  });

  it("holds the first port of its block, so no other process takes the block, and passes over a port in use", async () => {
    const port = await freePort();
    const listen = async (wanted: number): Promise<string> =>
      new Promise((resolve) => {
        const server = createServer();
        server.once("error", (error: NodeJS.ErrnoException) => { resolve(error.code ?? "error"); });
        server.listen(wanted, "127.0.0.1", () => { server.unref(); resolve("listening"); });
      });
    expect(await listen(blockOf(port) * PORTS_PER_PROCESS)).toBe("EADDRINUSE");
    expect(await listen(port + 1)).toBe("listening");
    expect(await freePort()).toBe(port + 2);
  });
});
