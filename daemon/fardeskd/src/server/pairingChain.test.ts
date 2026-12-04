// SEC-04 on a real daemon: a device paired through another device's window records that device; revoking a device takes
// the devices it paired (the answer and the audit say how many and which); a window of a revoked device pairs nothing;
// the opener's own Tailscale node cannot pair itself a second token.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TEST_TOKEN, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { SELF_STABLE_ID, callFromNetwork, networkAddress, pairedTokenFromNetwork, phoneNode, redeemFromNetwork, startNetworkRig } from "../../test/support/networkNode.js";
import type { NetworkRig } from "../../test/support/networkNode.js";
import { AUDIT_FILE, UNAUTHENTICATED_AUDIT_FILE, readAudit } from "../audit/store.js";
import { MASTER_DEVICE_ID } from "../auth/deviceRegistry.js";
import { OPENER_GONE_MESSAGE, OWN_NODE_MESSAGE } from "../auth/pairOps.js";
import { authDeviceListSchema, loginResultSchema, pairCodeResultSchema, revokeResultSchema } from "../contract/schema.js";
import type { LoginResult } from "../contract/schema.js";

let daemon: TestDaemon | undefined;
let rig: NetworkRig | undefined;

afterEach(async () => {
  await daemon?.close();
  await rig?.daemon.close();
  daemon = undefined;
  rig = undefined;
});

async function openWindow(running: TestDaemon, token: string): Promise<string> {
  const response = await running.call("POST", "/v1/auth/pair-code", undefined, token);
  expect(response.status).toBe(200);
  return pairCodeResultSchema.parse(response.json).code;
}

/** Pairs `name` from loopback through a window that `opener` (a device token, or the master token) opened. */
async function pairThrough(running: TestDaemon, opener: string, name: string): Promise<LoginResult> {
  const code = await openWindow(running, opener);
  const response = await running.call("POST", "/v1/auth/pair", { code, deviceName: name }, null);
  expect(response.status).toBe(200);
  return loginResultSchema.parse(response.json);
}

async function devices(running: TestDaemon): Promise<{ name: string; pairedBy?: string | undefined; revoked: boolean }[]> {
  return authDeviceListSchema.parse((await running.call("GET", "/v1/auth/devices")).json).devices;
}

const statusWith = async (running: TestDaemon, token: string): Promise<number> => (await running.call("GET", "/v1/machine", undefined, token)).status;

describe("who paired whom on a running daemon (SEC-04)", () => {
  it("lists the master or the opening device as pairedBy", async () => {
    daemon = await startTestDaemon();
    const phone = await pairThrough(daemon, TEST_TOKEN, "Phone");
    await pairThrough(daemon, phone.token, "Laptop");
    expect((await devices(daemon)).map((device) => [device.name, device.pairedBy])).toEqual([["Phone", MASTER_DEVICE_ID], ["Laptop", phone.deviceId]]);
  });

  it("revokes the chain with the device, answers how many went through it and writes one audit line with the ids", async () => {
    daemon = await startTestDaemon();
    const phone = await pairThrough(daemon, TEST_TOKEN, "Phone");
    const laptop = await pairThrough(daemon, phone.token, "Laptop");
    const watch = await pairThrough(daemon, laptop.token, "Watch");
    const studio = await pairThrough(daemon, TEST_TOKEN, "Studio");
    const answer = await daemon.call("POST", "/v1/auth/revoke", { device: phone.deviceId });
    expect(revokeResultSchema.parse(answer.json)).toEqual({ revoked: 3, chained: 2 });
    for (const token of [phone.token, laptop.token, watch.token]) expect(await statusWith(daemon, token)).toBe(401);
    expect(await statusWith(daemon, studio.token)).toBe(200);
    const lines = readAudit(daemon.config.stateDir, null).filter((entry) => entry.event === "devices_revoked");
    expect(lines).toEqual([expect.objectContaining({ deviceId: MASTER_DEVICE_ID, route: "/v1/auth/revoke", revokedIds: [phone.deviceId, laptop.deviceId, watch.deviceId], chainedIds: [laptop.deviceId, watch.deviceId] })]);
    const auditText = readFileSync(join(daemon.config.stateDir, AUDIT_FILE), "utf8");
    for (const token of [TEST_TOKEN, phone.token, laptop.token, watch.token]) expect(auditText).not.toContain(token);
  });

  it("keeps the asking device and what it paired out of the chain it revokes", async () => {
    daemon = await startTestDaemon();
    const phone = await pairThrough(daemon, TEST_TOKEN, "Phone");
    const laptop = await pairThrough(daemon, phone.token, "Laptop");
    const tablet = await pairThrough(daemon, phone.token, "Tablet");
    const watch = await pairThrough(daemon, laptop.token, "Watch");
    const answer = await daemon.call("POST", "/v1/auth/revoke", { device: phone.deviceId }, laptop.token);
    expect(revokeResultSchema.parse(answer.json)).toEqual({ revoked: 2, chained: 1 });
    expect(await statusWith(daemon, tablet.token)).toBe(401);
    expect([await statusWith(daemon, laptop.token), await statusWith(daemon, watch.token)]).toEqual([200, 200]);
  });

  it("refuses a code of a window whose opening device was revoked before the redeem, and pairs nothing", async () => {
    daemon = await startTestDaemon();
    const phone = await pairThrough(daemon, TEST_TOKEN, "Phone");
    const code = await openWindow(daemon, phone.token);
    expect((await daemon.call("POST", "/v1/auth/revoke", { device: phone.deviceId })).status).toBe(200);
    const refused = await daemon.call("POST", "/v1/auth/pair", { code, deviceName: "Hidden" }, null);
    expect(refused.status).toBe(401);
    expect(JSON.stringify(refused.json)).toContain(OPENER_GONE_MESSAGE);
    expect((await devices(daemon)).map((device) => device.name)).toEqual(["Phone"]);
  });

  it("still logs out a device alone: the devices it paired keep working", async () => {
    daemon = await startTestDaemon();
    const phone = await pairThrough(daemon, TEST_TOKEN, "Phone");
    const laptop = await pairThrough(daemon, phone.token, "Laptop");
    expect((await daemon.call("POST", "/v1/auth/logout", { apnsToken: null }, phone.token)).status).toBe(200);
    expect(await statusWith(daemon, laptop.token)).toBe(200);
  });
});

describe.skipIf(networkAddress === null)("a redeem from the opener's own Tailscale node (SEC-04)", () => {
  it("is refused (403, audited) before the code is touched; the same code then pairs another node", async () => {
    rig = await startNetworkRig();
    rig.tailscale.setDevice(rig.address, phoneNode("node-phone"));
    const phone = await pairedTokenFromNetwork(rig);
    const opened = await callFromNetwork(rig, "POST", "/v1/auth/pair-code", phone.token);
    const { code } = pairCodeResultSchema.parse(opened.json);
    const refused = await redeemFromNetwork(rig, code, "Second token");
    expect(refused.status).toBe(403);
    expect(JSON.stringify(refused.json)).toContain(OWN_NODE_MESSAGE);
    const failed = readAudit(rig.daemon.config.stateDir, null).filter((entry) => entry.event === "pairing_failed");
    expect(failed).toEqual([expect.objectContaining({ result: 403, peer: "phone", route: "/v1/auth/pair" })]);
    expect(readFileSync(join(rig.daemon.config.stateDir, UNAUTHENTICATED_AUDIT_FILE), "utf8")).not.toContain(code);
    rig.tailscale.setDevice(rig.address, phoneNode("node-tablet"));
    const paired = await redeemFromNetwork(rig, code, "Tablet");
    expect(paired.status).toBe(200);
    expect((await devices(rig.daemon)).map((device) => [device.name, device.pairedBy])).toEqual([["Test iPhone", MASTER_DEVICE_ID], ["Tablet", phone.deviceId]]);
  });

  it("does not apply to a window of the master token: the computer's own node pairs through it", async () => {
    rig = await startNetworkRig();
    rig.tailscale.setDevice(rig.address, { ...phoneNode(SELF_STABLE_ID), name: "studio.example.ts.net." });
    const code = await openWindow(rig.daemon, TEST_TOKEN);
    expect((await redeemFromNetwork(rig, code, "Studio app")).status).toBe(200);
  });
});
