// Update All with signed packages (feature `signed-update`): the hub checks the package it takes while it trusts a key,
// passes the signature on, and every receiver that trusts a key checks it again. Mixed versions: a stand-in for a daemon
// older than the feature (test/support/olderPeer.ts) on either side of the hub.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { hubConfig } from "../../test/support/hubRig.js";
import { TEST_TOKEN, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { startOlderPeer } from "../../test/support/olderPeer.js";
import type { OlderPeer } from "../../test/support/olderPeer.js";
import { installDirWith, makeRelease, makeTestPublisher, scriptInstaller } from "../../test/support/release.js";
import type { Release, ScriptInstaller } from "../../test/support/release.js";
import { errorResponseSchema, updateAllResultSchema } from "../contract/schema.js";

const publisher = makeTestPublisher();
const open: { close(): Promise<void> }[] = [];

afterEach(async () => {
  for (const item of open.splice(0)) await item.close();
});

/** One daemon of the fleet: its version, its installed package with or without signature, and the keys it trusts. */
type Side = { version: string; release: Release | null; signature?: string; trust?: string[] };
type Started = { daemon: TestDaemon; script: ScriptInstaller };

async function start(side: Side, config: Record<string, unknown>): Promise<Started> {
  const script = scriptInstaller(0, "installing");
  const installDir = installDirWith(side.release, side.signature ?? null);
  const daemon = await startTestDaemon({ ...config, update: { trustedKeys: side.trust ?? [] } }, { version: side.version, update: { installDir, installer: script.installer } });
  open.push(daemon);
  return { daemon, script };
}

async function rig(hubSide: Side, peerSide: Side): Promise<{ hub: Started; peer: Started }> {
  const peer = await start(peerSide, { name: "Peer A" });
  const hub = await start(hubSide, await hubConfig(peer.daemon.url));
  return { hub, peer };
}

async function hubWithOlderPeer(hubSide: Side, peerVersion: string, peerRelease: Release | null): Promise<{ hub: Started; older: OlderPeer }> {
  const older = await startOlderPeer(peerVersion, peerRelease);
  open.push(older);
  return { hub: await start(hubSide, await hubConfig(older.url)), older };
}

const updateAllOn = async (hub: TestDaemon): Promise<{ status: number; json: unknown }> => hub.call("POST", "/v1/hub/update-all", undefined, TEST_TOKEN);
const peerRow = (json: unknown): unknown => updateAllResultSchema.parse(json).machines.find((row) => row.name === "Peer A");

describe("a hub that trusts a key", () => {
  it("takes the signed package of the newer peer, checks it, and installs it on itself with its signature", async () => {
    const release = makeRelease("4.3.0");
    const signature = publisher.sign(release);
    const { hub } = await rig({ version: "4.2.0", release: null, trust: [publisher.publicLine] }, { version: "4.3.0", release, signature, trust: [publisher.publicLine] });
    const result = updateAllResultSchema.parse((await updateAllOn(hub.daemon)).json);
    expect(result).toMatchObject({ source: "Peer A", version: "4.3.0" });
    expect(result.machines[0]).toMatchObject({ name: "hub-box", result: "started" });
    const { packageDir, packageVersion } = await hub.script.ran();
    expect(packageVersion).toBe("4.3.0");
    expect(readFileSync(join(packageDir, "release-signature.json"), "utf8")).toBe(signature);
  });

  it("refuses the package of a newest peer older than the feature (no signature route) and installs nothing anywhere", async () => {
    const { hub, older } = await hubWithOlderPeer({ version: "4.2.0", release: null, trust: [publisher.publicLine] }, "4.3.0", makeRelease("4.3.0"));
    const response = await updateAllOn(hub.daemon);
    expect(response.status).toBe(404);
    expect(errorResponseSchema.parse(response.json).error.message).toBe(
      "no machine can give a release package that verifies, so no machine was updated (Peer A: this machine installs only signed release packages, and this package came without a signature: update it from a machine that has the signed release)",
    );
    expect(older.received).toHaveLength(0);
  });

  it("refuses a peer that reports the newest version but hands over a package signed for another version", async () => {
    const release = makeRelease("4.3.0");
    const { hub } = await rig({ version: "4.2.0", release: null, trust: [publisher.publicLine] }, { version: "4.3.0", release, signature: publisher.sign(release, "4.3.1") });
    const response = await updateAllOn(hub.daemon);
    expect(response.status).toBe(404);
    expect(errorResponseSchema.parse(response.json).error.message).toContain("Peer A: it reports version 4.3.0, but its package is signed for version 4.3.1");
  });

  it("updates an older peer that knows no signatures through the unchanged lifeline: the extra header is ignored there", async () => {
    const release = makeRelease("4.3.0");
    const signature = publisher.sign(release);
    const { hub, older } = await hubWithOlderPeer({ version: "4.3.0", release, signature, trust: [publisher.publicLine] }, "4.1.0", null);
    expect(peerRow((await updateAllOn(hub.daemon)).json)).toMatchObject({ result: "started", from: "4.1.0" });
    expect(older.received).toHaveLength(1);
    expect(older.received[0]?.bytes.equals(release.bytes)).toBe(true);
    expect(older.received[0]?.headers["x-fardesk-package-sha256"]).toBe(release.sha256);
  });
});

describe("a receiver that trusts a key, behind a hub that trusts none", () => {
  it("installs the signed package the hub passes on with its signature", async () => {
    const release = makeRelease("4.3.0");
    const { hub, peer } = await rig({ version: "4.3.0", release, signature: publisher.sign(release) }, { version: "4.1.0", release: null, trust: [publisher.publicLine] });
    expect(peerRow((await updateAllOn(hub.daemon)).json)).toMatchObject({ result: "started" });
    expect((await peer.script.ran()).packageVersion).toBe("4.3.0");
  });

  it("refuses an unsigned package with a plain reason in the Update All answer, and installs nothing", async () => {
    const { hub } = await rig({ version: "4.3.0", release: makeRelease("4.3.0") }, { version: "4.1.0", release: null, trust: [publisher.publicLine] });
    expect(peerRow((await updateAllOn(hub.daemon)).json)).toEqual({
      name: "Peer A",
      from: "4.1.0",
      result: "failed",
      message: "Peer A refused the update: peer Peer A: this machine installs only signed release packages, and this package came without a signature: update it from a machine that has the signed release",
    });
  });
});

describe("a fleet where nobody trusts a key", () => {
  it("updates with unsigned packages exactly as before, also from and to a daemon older than the feature", async () => {
    const { hub, older } = await hubWithOlderPeer({ version: "4.3.0", release: makeRelease("4.3.0") }, "4.1.0", null);
    expect(peerRow((await updateAllOn(hub.daemon)).json)).toMatchObject({ result: "started" });
    expect(older.received[0]?.headers["x-fardesk-package-signature"]).toBeUndefined();
    const newest = await hubWithOlderPeer({ version: "4.2.0", release: null }, "4.3.0", makeRelease("4.3.0"));
    expect(updateAllResultSchema.parse((await updateAllOn(newest.hub.daemon)).json)).toMatchObject({ source: "Peer A", version: "4.3.0" });
    expect((await newest.hub.script.ran()).packageVersion).toBe("4.3.0");
  });
});
