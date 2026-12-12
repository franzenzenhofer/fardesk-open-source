// The test daemon helper itself (test/support/daemon.ts): a start that fails half way leaves nothing running (TDA-21).
import { existsSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import type { Server } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HOOK_SOCKET_FILE } from "../agents/claude/hooks/socket.js";
import { startTestDaemon } from "../../test/support/daemon.js";
import { makeTempDir } from "../../test/support/env.js";

const held: Server[] = [];
const folders: string[] = [];
afterEach(async () => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  await Promise.all(held.splice(0).map(async (server) => new Promise<void>((resolve) => { server.close(() => { resolve(); }); })));
});

async function takenPort(): Promise<number> {
  const server = createServer();
  held.push(server);
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", () => { resolve(); }); });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port assigned");
  return address.port;
}

describe("startTestDaemon", () => {
  it("closes the services it started when the server cannot listen", async () => {
    const port = await takenPort();
    const stateDir = makeTempDir("fds-taken-");
    folders.push(stateDir);
    await expect(startTestDaemon({ bind: { address: "127.0.0.1", port }, stateDir })).rejects.toThrow(/EADDRINUSE/);
    const socket = join(stateDir, HOOK_SOCKET_FILE);
    expect(existsSync(socket), "the hook socket of the services is closed and gone").toBe(false);
  });
});
