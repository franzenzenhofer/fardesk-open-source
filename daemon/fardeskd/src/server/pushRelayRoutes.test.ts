// The relay registration of a paired phone: handed over in relay mode only, ended by delete, revoke and logout.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TEST_TOKEN, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { startRelayServer } from "../../test/support/relayServer.js";
import type { RelayTestServer } from "../../test/support/relayServer.js";
import { FEATURES } from "../contract/features.js";
import { loginResultSchema, machineSchema, pairCodeResultSchema, pushRelayRequestSchema } from "../contract/schema.js";
import type { PushRelayRequest } from "../contract/schema.js";
import { RELAY_DEVICES_FILE } from "../push/relayStore.js";

let daemon: TestDaemon;
let relay: RelayTestServer;

afterEach(async () => {
  await daemon.close();
  await relay.stop();
});

const ID_A = "Zk3vQ9mT2xLp7WcR5nYb8H";
const ID_B = "Yj2uP8lS1wKo6VbQ4mXa7G";

const registration = (relayId: string, overrides: Partial<PushRelayRequest> = {}): PushRelayRequest => ({
  relayUrl: relay.url,
  relayId,
  sendSecret: "s".repeat(43),
  key: "k".repeat(43),
  notifications: ["permission", "done"],
  ...overrides,
});

async function start(mode: "relay" | "direct" | "off" | null): Promise<void> {
  relay = await startRelayServer();
  daemon = await startTestDaemon(mode === null ? {} : { push: { mode } });
}

async function pairDevice(name: string): Promise<{ token: string; deviceId: string }> {
  const opened = pairCodeResultSchema.parse((await daemon.call("POST", "/v1/auth/pair-code", undefined, TEST_TOKEN)).json);
  const login = loginResultSchema.parse((await daemon.call("POST", "/v1/auth/pair", { code: opened.code, deviceName: name }, null)).json);
  return { token: login.token, deviceId: login.deviceId };
}

const stored = (): { relayId: string; deviceId: string }[] =>
  (JSON.parse(readFileSync(join(daemon.config.stateDir, RELAY_DEVICES_FILE), "utf8")) as { devices: { relayId: string; deviceId: string }[] }).devices;

describe("machine facts", () => {
  it("announces the feature and the mode: relay for a machine without its own key, direct with one, as configured otherwise", async () => {
    expect(FEATURES).toContain("push-relay");
    const modes: [Parameters<typeof start>[0], string][] = [[null, "relay"], ["direct", "direct"], ["off", "off"]];
    for (const [configured, expected] of modes) {
      await start(configured);
      const machine = machineSchema.parse((await daemon.call("GET", "/v1/machine")).json);
      expect(machine.pushMode).toBe(expected);
      expect(machine.features).toContain("push-relay");
      await daemon.close();
      await relay.stop();
    }
    await start(null);
  });
});

describe("POST /v1/push/relay", () => {
  it("remembers the registration of the calling device and replaces one with the same relay id", async () => {
    await start("relay");
    const phone = await pairDevice("Phone");
    expect((await daemon.call("POST", "/v1/push/relay", registration(ID_A), phone.token)).status).toBe(200);
    expect((await daemon.call("POST", "/v1/push/relay", registration(ID_A, { notifications: [] }), phone.token)).status).toBe(200);
    expect(stored()).toEqual([{ ...registration(ID_A, { notifications: [] }), deviceId: phone.deviceId, registeredAt: expect.any(String) as string }]);
  });

  it("refuses a registration unless the machine pushes through the relay", async () => {
    for (const mode of ["direct", "off"] as const) {
      await start(mode);
      const response = await daemon.call("POST", "/v1/push/relay", registration(ID_A));
      expect(response.status).toBe(409);
      await daemon.close();
      await relay.stop();
    }
    await start("relay");
  });

  it("refuses a body that is not a relay registration or names an insecure relay", async () => {
    await start("relay");
    expect(pushRelayRequestSchema.safeParse(registration(ID_A, { relayUrl: "http://relay.example.com" })).success).toBe(false);
    expect((await daemon.call("POST", "/v1/push/relay", registration(ID_A, { relayUrl: "http://relay.example.com" }))).status).toBe(400);
    expect((await daemon.call("POST", "/v1/push/relay", { ...registration(ID_A), key: "short" })).status).toBe(400);
    expect((await daemon.call("POST", "/v1/push/relay", registration(ID_A), null)).status).toBe(401);
  });
});

describe("ending a registration", () => {
  it("DELETE forgets it and unregisters it at the relay", async () => {
    await start("relay");
    await daemon.call("POST", "/v1/push/relay", registration(ID_A));
    await daemon.call("POST", "/v1/push/relay", registration(ID_B));
    expect((await daemon.call("DELETE", `/v1/push/relay/${ID_A}`)).status).toBe(200);
    expect(stored().map((entry) => entry.relayId)).toEqual([ID_B]);
    expect(relay.requests).toEqual([{ method: "POST", path: "/v1/unregister", body: { relayId: ID_A, sendSecret: "s".repeat(43) } }]);
  });

  it("revoking the device that handed it over unregisters it, and leaves other devices alone", async () => {
    await start("relay");
    const phone = await pairDevice("Phone");
    const tablet = await pairDevice("Tablet");
    await daemon.call("POST", "/v1/push/relay", registration(ID_A), phone.token);
    await daemon.call("POST", "/v1/push/relay", registration(ID_B), tablet.token);
    expect((await daemon.call("POST", "/v1/auth/revoke", { device: "Phone" })).status).toBe(200);
    await waitUntil(() => relay.requests.length === 1);
    expect(relay.requests[0]?.body["relayId"]).toBe(ID_A);
    expect(stored().map((entry) => entry.relayId)).toEqual([ID_B]);
  });

  it("logging out unregisters it too", async () => {
    await start("relay");
    const phone = await pairDevice("Phone");
    await daemon.call("POST", "/v1/push/relay", registration(ID_A), phone.token);
    expect((await daemon.call("POST", "/v1/auth/logout", { apnsToken: null }, phone.token)).status).toBe(200);
    await waitUntil(() => relay.requests.length === 1);
    expect(stored()).toEqual([]);
  });
});
