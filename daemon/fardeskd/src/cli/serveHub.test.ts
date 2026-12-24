// `fardeskd serve` with the hub on: a peer that accepts the connection and never answers, while this computer's own
// Tailscale shows that peer's node offline, is reported as "not-on-tailscale" (STATES.md M4) - end to end, real processes.
import { createServer } from "node:net";
import type { Server } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createClaudeHome } from "../../test/support/claudeHome.js";
import { captureIo, runWithoutProcesses, writeCliConfig } from "../../test/support/cliConfig.js";
import { TEST_TOKEN } from "../../test/support/daemon.js";
import { waitUntil, waitUntilAsync } from "../../test/support/env.js";
import { freePort } from "../../test/support/ports.js";
import { createFakeTailscale } from "../../test/support/fakeTailscale.js";
import { hubStateSchema } from "../contract/schema.js";
import { createRealOwned } from "../agents/claude/service/ownedFactory.js";
import { runCli } from "./index.js";

const servers: Server[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

async function silentPeer(): Promise<number> {
  const port = await freePort();
  const server = createServer(() => undefined);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return port;
}

describe("serve with the hub on", () => {
  it("reports a silent peer that Tailscale shows offline as not-on-tailscale", async () => {
    const [sleepyPort, port] = [await silentPeer(), await freePort()];
    const fake = createFakeTailscale("100.64.0.1");
    fake.setStatus(JSON.stringify({ BackendState: "Running", Peer: { "nodekey:a": { TailscaleIPs: ["127.0.0.1"], Online: false } } }));
    const home = createClaudeHome();
    const { path } = writeCliConfig({
      claudeHome: home.dir,
      port,
      overrides: {
        hub: { enabled: true, probeMs: 500 },
        peers: [{ name: "Sleepy", url: `http://127.0.0.1:${sleepyPort}` }],
        coordinator: { peerTokens: { Sleepy: TEST_TOKEN } },
      },
    });
    const io = captureIo();
    const exit = runCli(["serve", "--config", path], io, { createOwned: createRealOwned, run: runWithoutProcesses, tailscaleCommands: [fake.binary] });
    await waitUntil(() => io.out.some((line) => line.includes("listening")));
    const sleepy = async (): Promise<ReturnType<typeof hubStateSchema.parse>["machines"][number] | undefined> => {
      const response = await fetch(`http://127.0.0.1:${port}/v1/hub`, { headers: { authorization: `Bearer ${TEST_TOKEN}` } });
      return hubStateSchema.parse(await response.json()).machines.find((machine) => machine.name === "Sleepy");
    };
    await waitUntilAsync(async () => (await sleepy())?.reason === "not-on-tailscale", 15_000);
    expect(await sleepy()).toMatchObject({ online: false, reason: "not-on-tailscale", problem: "This computer is not on Tailscale or is asleep." });
    io.stop();
    expect(await exit).toBe(0);
    home.dispose();
  }, 30_000);
});
