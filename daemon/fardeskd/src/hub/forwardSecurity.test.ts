// What the hub refuses to forward (SEC-07, F05, F06), what a member keeps of a device that registered through the hub
// (SEC-03, SEC-13) and the cap on a member's answer (SEC-15), against real daemons.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pairAs } from "../../test/support/auth.js";
import { TEST_TOKEN, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil, waitUntilAsync } from "../../test/support/env.js";
import { hubConfig } from "../../test/support/hubRig.js";
import { startRelayServer } from "../../test/support/relayServer.js";
import type { RelayTestServer } from "../../test/support/relayServer.js";
import { RELAY_DEVICES_FILE } from "../push/relayStore.js";
import { MAX_ANSWER_BYTES, answerLimitFor, readBoundedAnswer } from "./boundedAnswer.js";
import { assertForwardable } from "./forwardRules.js";

const ID_A = "Zk3vQ9mT2xLp7WcR5nYb8H";
const ID_B = "Yj2uP8lS1wKo6VbQ4mXa7G";
const PEER = "/m/Peer%20A";

let peer: TestDaemon;
let hub: TestDaemon;
let relay: RelayTestServer;

beforeEach(async () => {
  relay = await startRelayServer();
  peer = await startTestDaemon({ name: "Peer A", push: { mode: "relay" } });
  hub = await startTestDaemon(await hubConfig(peer.url));
  await waitUntilAsync(async () => (await hub.call("GET", `${PEER}/v1/machine`)).status === 200);
});

afterEach(async () => {
  await hub.close();
  await peer.close();
  await relay.stop();
});

const registration = (relayId: string): Record<string, unknown> => ({ relayUrl: relay.url, relayId, sendSecret: "s".repeat(43), key: "k".repeat(43), notifications: ["permission"] });
const stored = (): { relayId: string; deviceId: string }[] =>
  (JSON.parse(readFileSync(join(peer.config.stateDir, RELAY_DEVICES_FILE), "utf8")) as { devices: { relayId: string; deviceId: string }[] }).devices;

describe("assertForwardable", () => {
  it("refuses a nested machine path, however it is written", () => {
    for (const path of ["/m/Other/v1/machine", "/m", "/%6d/Other/v1/machine", "/v1/../m/Other/v1/auth/rotate-token", "//m/Other"]) {
      expect(() => { assertForwardable("master", path); }, path).toThrow(/not forwarded/);
      expect(() => { assertForwardable("device-1", path); }, path).toThrow(/not forwarded/);
    }
  });

  it("never forwards the pairing redeem, and keeps master-only routes and peer auth from a device", () => {
    expect(() => { assertForwardable("master", "/v1/auth/pair"); }).toThrow(/redeemed on the machine itself/);
    expect(() => { assertForwardable("device-1", "/v1/%61uth/pair"); }).toThrow(/redeemed on the machine itself/);
    for (const path of ["/v1/homes/reload", "/V1/Homes/Reload/", "/v1/push/forget", "/v1/auth/rotate-token", "/v1/auth/pair-code", "/v1/auth"]) {
      expect(() => { assertForwardable("device-1", path); }, path).toThrow(/master token is required/);
    }
    expect(() => { assertForwardable("master", "/v1/homes/reload"); }).not.toThrow();
    expect(() => { assertForwardable("master", "/v1/auth/pair-code"); }).not.toThrow();
    for (const path of ["/v1/auth/devices", "/v1/auth/revoke", "/v1/sessions", "/v1/push/relay/abc"]) expect(() => { assertForwardable("device-1", path); }, path).not.toThrow();
    expect(() => { assertForwardable("device-1", "/v1/%zz"); }).toThrow(/URL encoding/);
  });
});

describe("a device on the hub", () => {
  it("cannot reach a master-only route or a nested hub path on a member; the master token reaches the route", async () => {
    const phone = await pairAs(hub, "Phone");
    expect((await hub.call("POST", `${PEER}/v1/homes/reload`, undefined, phone.token)).status).toBe(401);
    expect((await hub.call("POST", `${PEER}/m/Peer%20A/v1/auth/rotate-token`, undefined, phone.token)).status).toBe(400);
    expect((await hub.call("POST", `${PEER}/v1/homes/reload`)).status).toBe(200);
  });

  it("does not pass a pairing redeem to the member, and the member's code stays usable there", async () => {
    const opened = (await hub.call("POST", `${PEER}/v1/auth/pair-code`)).json as { code: string };
    expect((await hub.call("POST", `${PEER}/v1/auth/pair`, { code: opened.code, deviceName: "Phone" }, null)).status).toBe(401);
    expect((await peer.call("POST", "/v1/auth/pair", { code: opened.code, deviceName: "Phone" }, null)).status).toBe(200);
  });

  it("registers a relay registration under its own device id on the member, not the master's (SEC-03)", async () => {
    const phone = await pairAs(hub, "Phone");
    expect((await hub.call("POST", `${PEER}/v1/push/relay`, registration(ID_A), phone.token)).status).toBe(200);
    expect(stored()).toEqual([expect.objectContaining({ relayId: ID_A, deviceId: phone.deviceId })]);
  });

  it("ignores an acting-device header the caller sends itself", async () => {
    const phone = await pairAs(hub, "Phone");
    const other = await pairAs(hub, "Other");
    const spoofed = await fetch(`${hub.url}${PEER}/v1/push/relay`, { method: "POST", headers: { authorization: `Bearer ${phone.token}`, "x-fardesk-acting-device": other.deviceId }, body: JSON.stringify(registration(ID_A)) });
    expect(spoofed.status).toBe(200);
    expect(stored()[0]?.deviceId).toBe(phone.deviceId);
  });

  it("can end only its own relay registration (SEC-13)", async () => {
    const phone = await pairAs(hub, "Phone");
    const other = await pairAs(hub, "Other");
    await hub.call("POST", `${PEER}/v1/push/relay`, registration(ID_A), phone.token);
    await hub.call("POST", `${PEER}/v1/push/relay`, registration(ID_B), other.token);
    expect((await hub.call("DELETE", `${PEER}/v1/push/relay/${ID_B}`, undefined, phone.token)).status).toBe(403);
    expect(stored().map((entry) => entry.relayId).sort()).toEqual([ID_A, ID_B].sort());
    expect((await hub.call("DELETE", `${PEER}/v1/push/relay/${ID_A}`, undefined, phone.token)).status).toBe(200);
    expect(stored().map((entry) => entry.relayId)).toEqual([ID_B]);
  });

  it("loses its registrations on every member when the hub revokes it (SEC-03)", async () => {
    const phone = await pairAs(hub, "Phone");
    const apnsToken = "c".repeat(64);
    await hub.call("POST", `${PEER}/v1/push/relay`, registration(ID_A), phone.token);
    await hub.call("POST", `${PEER}/v1/devices`, { apnsToken, environment: "sandbox", name: "Phone", notifications: ["done"] }, phone.token);
    expect(readFileSync(join(peer.config.stateDir, "devices.json"), "utf8")).toContain(apnsToken);
    expect((await hub.call("POST", "/v1/auth/revoke", { device: "Phone" })).status).toBe(200);
    await waitUntil(() => stored().length === 0);
    await waitUntil(() => !readFileSync(join(peer.config.stateDir, "devices.json"), "utf8").includes(apnsToken));
    // The member unregisters at the relay after it wrote its file, so the request comes a moment after the file changed.
    await waitUntil(() => relay.requests.length > 0);
    expect(relay.requests.map((request) => request.path)).toEqual(["/v1/unregister"]);
  });

  it("cannot make a member forget other devices' registrations: /v1/push/forget is master only", async () => {
    const phone = await pairAs(peer, "Phone");
    expect((await peer.call("POST", "/v1/push/forget", { deviceIds: ["x"], apnsTokens: [] }, phone.token)).status).toBe(401);
    expect((await peer.call("POST", "/v1/push/forget", { deviceIds: ["x"], apnsTokens: [] }, TEST_TOKEN)).status).toBe(200);
  });
});

describe("a member that refuses the revoke message", () => {
  it("is logged and kept for later, and does not stop the revoke on the hub", async () => {
    const other = await startTestDaemon({ name: "Peer B" });
    const logs: string[] = [];
    const lonely = await startTestDaemon({ name: "hub-two", hub: { enabled: true, probeMs: 200 }, peers: [{ name: "Peer B", url: other.url }], coordinator: { peerTokens: { "Peer B": "x".repeat(64) } } });
    try {
      const phone = await pairAs(lonely, "Phone");
      const original = process.stderr.write.bind(process.stderr);
      process.stderr.write = ((chunk: string | Uint8Array): boolean => { logs.push(String(chunk)); return true; });
      try {
        expect((await lonely.call("POST", "/v1/auth/revoke", { device: phone.deviceId })).status).toBe(200);
        await waitUntil(() => logs.some((line) => line.includes("hub_revoke_not_forwarded") && line.includes("kept for later")));
      } finally {
        process.stderr.write = original;
      }
    } finally {
      await lonely.close();
      await other.close();
    }
  });
});

describe("a member's answer", () => {
  it("is cut off above the cap, by its declared length and by what it really sends", async () => {
    const declared = new Response("x", { headers: { "content-length": String(MAX_ANSWER_BYTES + 1) } });
    expect(await readBoundedAnswer(declared, MAX_ANSWER_BYTES)).toBeNull();
    const chunk = new Uint8Array(1_000);
    let sent = 0;
    const endless = new Response(new ReadableStream<Uint8Array>({ pull(controller): void { sent += 1; controller.enqueue(chunk); } }));
    expect(await readBoundedAnswer(endless, 10_000)).toBeNull();
    expect(sent).toBeLessThan(50);
  });

  it("is machine_offline, not an internal error, when the member's body breaks off half way", async () => {
    let sent = false;
    const broken = new Response(new ReadableStream<Uint8Array>({
      pull(controller): void {
        if (sent) controller.error(new Error("socket hang up"));
        else controller.enqueue(new Uint8Array(10));
        sent = true;
      },
    }));
    await expect(readBoundedAnswer(broken, 100)).rejects.toMatchObject({ code: "machine_offline" });
  });

  it("is read whole below the cap, empty or not", async () => {
    expect(Buffer.from((await readBoundedAnswer(new Response("hello"), 100)) ?? []).toString()).toBe("hello");
    expect((await readBoundedAnswer(new Response(null), 100))?.byteLength).toBe(0);
  });

  it("has a larger cap only for pictures, attachments and the release package", () => {
    expect(answerLimitFor("/v1/sessions/s1/activity?limit=5")).toBe(MAX_ANSWER_BYTES);
    expect(answerLimitFor("/v1/update/package")).toBeGreaterThan(MAX_ANSWER_BYTES);
    expect(answerLimitFor("/v1/sessions/s1/attachments/a.png")).toBeGreaterThanOrEqual(MAX_ANSWER_BYTES);
  });
});
