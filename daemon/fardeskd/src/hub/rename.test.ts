// Renaming a machine through the hub (real daemons on 127.0.0.1): the configured name keeps routing, the display
// name is what is shown, and no two machines ever share a name. Also a stand-alone daemon with peers in its config.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hubConfig } from "../../test/support/hubRig.js";
import { waitUntilAsync } from "../../test/support/env.js";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { errorResponseSchema, hubStateSchema, machineSchema } from "../contract/schema.js";

let peer: TestDaemon;
let hub: TestDaemon;

const PEER_PATH = "/m/Peer%20A/v1/machine";
const rename = async (path: string, name: string | null): Promise<{ status: number; json: unknown }> => hub.call("POST", `${path}/name`, { name });
const hubEntry = async (name: string): Promise<ReturnType<typeof hubStateSchema.parse>["machines"][number] | undefined> =>
  hubStateSchema.parse((await hub.call("GET", "/v1/hub")).json).machines.find((machine) => machine.name === name);


async function expectConflict(path: string, name: string): Promise<void> {
  const response = await rename(path, name);
  expect(response.status).toBe(409);
  const failure = errorResponseSchema.parse(response.json);
  expect(failure.error.code).toBe("conflict");
  expect(failure.error.message).toContain("another machine is already called");
}

beforeEach(async () => {
  peer = await startTestDaemon({ name: "Peer A" });
  hub = await startTestDaemon(await hubConfig(peer.url));
  await waitUntilAsync(async () => (await hubEntry("Peer A"))?.online === true);
  await waitUntilAsync(async () => (await hub.call("GET", PEER_PATH)).status === 200);
});

afterEach(async () => {
  await hub.close();
  await peer.close();
});

describe("POST /m/<machine>/v1/machine/name through the hub", () => {
  it("renames a peer: it keeps its configured name for routing and shows the display name everywhere", async () => {
    const response = await rename(PEER_PATH, "  Office Mac ");
    expect(response.status).toBe(200);
    expect(machineSchema.parse(response.json)).toMatchObject({ name: "Peer A", displayName: "Office Mac" });
    expect(machineSchema.parse(peer.services.machine())).toMatchObject({ displayName: "Office Mac" });
    expect(JSON.parse(readFileSync(join(peer.config.stateDir, "machine-label.json"), "utf8"))).toEqual({ displayName: "Office Mac" });
    await waitUntilAsync(async () => (await hubEntry("Peer A"))?.displayName === "Office Mac");
    await waitUntilAsync(async () => machineSchema.parse((await hub.call("GET", PEER_PATH)).json).displayName === "Office Mac");
    expect((await hub.call("GET", "/m/Peer%20A/v1/sessions")).status).toBe(200);
  });

  it("renames the hub itself and advertises the feature", async () => {
    expect((await rename("/m/hub-box/v1/machine", "Main hub")).status).toBe(200);
    expect((await hubEntry("hub-box"))?.displayName).toBe("Main hub");
    const own = machineSchema.parse((await hub.call("GET", "/v1/machine")).json);
    expect(own).toMatchObject({ name: "hub-box", displayName: "Main hub" });
    expect(own.features).toContain("machine-display-name");
  });

  it("refuses a display name another machine already has, in any case", async () => {
    await rename(PEER_PATH, "Office Mac");
    await expectConflict("/m/hub-box/v1/machine", "Office Mac");
    await expectConflict("/m/hub-box/v1/machine", "  office MAC ");
    expect((await hubEntry("hub-box"))?.displayName).toBeUndefined();
  });

  it("refuses a taken name on the hub's own plain route too, so no path skips the check", async () => {
    await rename(PEER_PATH, "Office Mac");
    expect((await hub.call("POST", "/v1/machine/name", { name: "OFFICE mac" })).status).toBe(409);
    expect((await hub.call("POST", "/v1/machine/name", { name: "peer a" })).status).toBe(409);
    expect((await hub.call("POST", "/v1/machine/name", { name: "Main hub" })).status).toBe(200);
  });

  it("refuses another machine's configured name, in any case", async () => {
    await expectConflict(PEER_PATH, "hub-box");
    await expectConflict(PEER_PATH, "DEAD");
    await expectConflict("/m/hub-box/v1/machine", "peer a");
    expect(machineSchema.parse(peer.services.machine()).displayName).toBeUndefined();
  });

  it("frees the name when it is cleared, with null or an empty text", async () => {
    await rename(PEER_PATH, "Office Mac");
    await expectConflict("/m/hub-box/v1/machine", "Office Mac");
    const cleared = await rename(PEER_PATH, null);
    expect(cleared.status).toBe(200);
    expect(machineSchema.parse(cleared.json).displayName).toBeUndefined();
    await waitUntilAsync(async () => (await hubEntry("Peer A"))?.displayName === undefined);
    expect((await rename("/m/hub-box/v1/machine", "Office Mac")).status).toBe(200);
    expect((await rename("/m/hub-box/v1/machine", "")).status).toBe(200);
    expect((await hubEntry("hub-box"))?.displayName).toBeUndefined();
  });

  it("keeps a machine's own name when it is renamed to the same text", async () => {
    expect((await rename(PEER_PATH, "Office Mac")).status).toBe(200);
    expect((await rename(PEER_PATH, "office mac")).status).toBe(200);
    expect((await rename(PEER_PATH, "Peer A")).status).toBe(200);
  });

  it("refuses an offline machine and an unknown one without storing anything", async () => {
    expect((await rename("/m/dead/v1/machine", "Garage")).status).toBe(503);
    expect((await rename("/m/nowhere/v1/machine", "Garage")).status).toBe(404);
    expect((await hubEntry("dead"))?.displayName).toBeUndefined();
  });

  it("answers a plain error for a name that is too long", async () => {
    const response = await rename(PEER_PATH, "x".repeat(41));
    expect(response.status).toBe(400);
  });

  it("needs a token", async () => {
    expect((await hub.call("POST", `${PEER_PATH}/name`, { name: "Nope" }, null)).status).toBe(401);
  });
});

describe("POST /v1/machine/name on a stand-alone daemon", () => {
  let solo: TestDaemon;

  beforeEach(async () => {
    solo = await startTestDaemon({ name: "Solo", peers: [{ name: "Neighbour", url: peer.url }] });
  });

  afterEach(async () => {
    await solo.close();
  });

  it("refuses a configured peer name, in any case, and accepts a free name", async () => {
    const clash = await solo.call("POST", "/v1/machine/name", { name: "neighbour" });
    expect(clash.status).toBe(409);
    const ok = await solo.call("POST", "/v1/machine/name", { name: "Desk" });
    expect(ok.status).toBe(200);
    expect(machineSchema.parse(ok.json)).toMatchObject({ name: "Solo", displayName: "Desk" });
    expect(machineSchema.parse((await solo.call("GET", "/v1/machine")).json).displayName).toBe("Desk");
  });
});
