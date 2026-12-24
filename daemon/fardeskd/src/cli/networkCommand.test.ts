// `fardeskd network` on a hub, on a member (also behind an older hub or one that is off) and on a computer without a hub.
import { createServer } from "node:http";
import type { Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { captureIo, runWithoutProcesses } from "../../test/support/cliConfig.js";
import { startTestDaemon, writeConfigFile } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { freePort } from "../../test/support/ports.js";
import { createFakeTailscale } from "../../test/support/fakeTailscale.js";
import { MEMBER_TOKEN, startMemberRig } from "../../test/support/memberRig.js";
import type { MemberRig, MemberRigOptions } from "../../test/support/memberRig.js";
import { createRealOwned } from "../agents/claude/service/ownedFactory.js";
import { runCli } from "./index.js";
import type { NetworkReport } from "./networkReport.js";

const TAILNET = JSON.stringify({
  BackendState: "Running",
  Self: { HostName: "laptop", OS: "macOS", TailscaleIPs: ["100.64.0.9"], Online: true },
  Peer: {
    a: { HostName: "spare-box", OS: "linux", TailscaleIPs: ["100.64.0.10"], Online: true },
    b: { DNSName: "test-phone.example.ts.net.", OS: "iOS", TailscaleIPs: ["100.64.0.11"], Online: true },
  },
});

let rig: MemberRig | null = null;
let single: TestDaemon | null = null;
let olderHub: Server | null = null;

afterEach(async () => {
  await rig?.close();
  await single?.close();
  olderHub?.close();
  rig = null;
  single = null;
  olderHub = null;
});

async function start(options: MemberRigOptions = {}): Promise<MemberRig> {
  rig = await startMemberRig(options);
  const { hub } = rig;
  await waitUntil(async () => JSON.stringify((await hub.call("GET", "/v1/hub")).json).includes('"name":"Laptop","sessions":0,"waiting":0,"working":0,"online":true'));
  return rig;
}

type Ran = { code: number; out: string; err: string };

async function network(daemon: TestDaemon, args: string[] = []): Promise<Ran> {
  const fake = createFakeTailscale("100.64.0.9");
  fake.setStatus(TAILNET);
  const io = captureIo();
  const code = await runCli(["network", ...args, "--config", writeConfigFile(daemon.config)], io, { createOwned: createRealOwned, run: runWithoutProcesses, tailscaleCommands: [fake.binary], publisherKeys: [], restartWaitMs: 0 });
  return { code, out: io.out.join("\n"), err: io.err.join("\n") };
}

const report = async (daemon: TestDaemon): Promise<NetworkReport> => JSON.parse((await network(daemon, ["--json"])).out) as NetworkReport;

describe("fardeskd network", () => {
  it("shows a member the hub's whole list, marks this computer, and names the devices that are not in it", async () => {
    const { member } = await start();
    const { code, out } = await network(member);
    expect(code).toBe(0);
    expect(out).toMatch(/^Studio +hub +online/m);
    expect(out).toMatch(/^Laptop +member, this computer +online/m);
    expect(out).toMatch(/^Box +member +offline: /m);
    expect(out).toMatch(/^ +spare-box +linux +online +100\.64\.0\.10 +computer without Fardesk here/m);
    expect(out).toMatch(/^ +test-phone +iOS +online +100\.64\.0\.11 +phone or tablet/m);
    expect(out).not.toContain(MEMBER_TOKEN);
  });

  it("gives the same as JSON on a member and on the hub", async () => {
    const { member, hub } = await start();
    const seen = await report(member);
    expect(seen).toMatchObject({ thisComputer: "Laptop", role: "member", hub: "Studio", complete: true, note: null });
    expect(seen.computers.map(({ name, role, thisComputer, online }) => ({ name, role, thisComputer, online }))).toEqual([
      { name: "Studio", role: "hub", thisComputer: false, online: true },
      { name: "Laptop", role: "member", thisComputer: true, online: true },
      { name: "Box", role: "member", thisComputer: false, online: false },
    ]);
    expect(seen.otherDevices.map((device) => device.name)).toEqual(["spare-box", "test-phone"]);
    const onHub = await report(hub);
    expect(onHub).toMatchObject({ thisComputer: "Studio", role: "hub", hub: "Studio", complete: true });
    expect(onHub.computers.map((computer) => computer.name)).toEqual(["Studio", "Laptop", "Box"]);
  });

  it("falls back to this computer and the Tailscale list, says so and exits 1 when the hub is off, older, or refuses", async () => {
    const off = await start({ memberHubUrl: `http://127.0.0.1:${await freePort()}` });
    const down = await network(off.member);
    expect(down.code).toBe(1);
    expect(down.out).toContain("the hub does not answer");
    expect(down.out).toMatch(/^Laptop +member, this computer +online/m);
    expect(down.out).toContain("spare-box");
    await off.close();

    const port = await freePort();
    olderHub = createServer((_request, response) => { response.writeHead(401, { "content-type": "application/json" }).end('{"error":{"code":"unauthorized","message":"unknown token"}}'); }).listen(port, "127.0.0.1");
    const older = await start({ memberHubUrl: `http://127.0.0.1:${port}` });
    expect((await network(older.member)).out).toContain("the hub runs an older Fardesk that cannot list its computers: update the hub");
    await older.close();

    rig = await startMemberRig({ hubPeerToken: "w".repeat(48) });
    expect((await report(rig.member)).note).toContain("the hub refused this computer");
  });

  it("shows a computer without a hub alone, and names an offline daemon plainly", async () => {
    single = await startTestDaemon({ name: "Solo" });
    const { code, out } = await network(single);
    expect(code).toBe(0);
    expect(out).toMatch(/^Solo +no hub, this computer +online/m);
    await single.stop();
    const stopped = await network(single);
    expect(stopped.code).toBe(1);
    expect(stopped.out).toMatch(/^Solo +no hub, this computer +offline: /m);
  });
});
