// Ports for servers that must know theirs before they listen. A port the system hands out (listen on 0, then close) is
// anybody's again until the server takes it, and many test processes run side by side. So every test process has a block of
// ports of its own, below the range the system hands out from (49152 and up). It owns the block while it listens on the
// block's first port, which ends with the process. The Swift tests share the scheme and the numbers
// (packages/FardeskKit/Tests/FardeskTestDaemon/TestPorts.swift).
import { createServer } from "node:net";
import type { Server } from "node:net";

const FIRST_PORT = 20_000;
const BLOCK_SIZE = 100;
const BLOCK_COUNT = 250;
const LOOPBACK = "127.0.0.1";

/** A server on `port`; null when somebody has the port. */
async function serverOn(port: number): Promise<Server | null> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") resolve(null);
      else reject(error);
    });
    server.listen(port, LOOPBACK, () => { resolve(server); });
  });
}

async function claimBlock(): Promise<number> {
  for (let offset = 0; offset < BLOCK_COUNT; offset += 1) {
    const base = FIRST_PORT + ((process.pid + offset) % BLOCK_COUNT) * BLOCK_SIZE;
    const claim = await serverOn(base);
    if (claim === null) continue;
    // Never closed: it is the claim. It does not keep the process alive.
    claim.unref();
    return base;
  }
  throw new Error(`all ${BLOCK_COUNT} blocks of test ports are taken`);
}

let ownBlock: Promise<number> | null = null;
let used = 0;

/** A port of this process's block on which nothing listens; the one given out last comes back last. */
export async function freePort(): Promise<number> {
  ownBlock ??= claimBlock();
  const base = await ownBlock;
  for (let tries = 1; tries < BLOCK_SIZE; tries += 1) {
    const port = base + 1 + (used % (BLOCK_SIZE - 1));
    used += 1;
    const server = await serverOn(port);
    if (server === null) continue;
    await new Promise((resolve) => server.close(resolve));
    return port;
  }
  throw new Error(`no free port in the block of test ports from ${base}`);
}
