import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { relayAnswer, startRelayServer } from "../../test/support/relayServer.js";
import type { RelayTestServer } from "../../test/support/relayServer.js";
import { createLogger } from "../core/log.js";
import { createRelayPush } from "./relayPush.js";

let server: RelayTestServer;

afterEach(async () => {
  await server.stop();
});

const ID_A = "a".repeat(22);
const ID_B = "b".repeat(22);

async function open(): Promise<{ push: ReturnType<typeof createRelayPush>; logs: string[] }> {
  server = await startRelayServer();
  const logs: string[] = [];
  const push = createRelayPush({ path: join(makeTempDir(), "push-relay.json"), now: () => new Date("2026-11-24T10:00:00.000Z"), log: createLogger((line) => logs.push(line), () => new Date()) });
  return { push, logs };
}

const registration = (relayId: string): Parameters<ReturnType<typeof createRelayPush>["register"]>[1] => ({ relayUrl: server.url, relayId, sendSecret: "s".repeat(43), key: "k".repeat(43), notifications: ["permission"] });

describe("relay push", () => {
  it("unregisters at the relay and forgets the registration of one relay id", async () => {
    const { push } = await open();
    push.register("device-1", registration(ID_A));
    push.register("device-1", registration(ID_B));
    await push.forgetRelay(ID_A);
    expect(push.channel.devices.list().map((entry) => entry.relayId)).toEqual([ID_B]);
    expect(server.requests).toEqual([{ method: "POST", path: "/v1/unregister", body: { relayId: ID_A, sendSecret: "s".repeat(43) } }]);
  });

  it("forgets every registration a paired device handed over and none of another", async () => {
    const { push } = await open();
    push.register("device-1", registration(ID_A));
    push.register("device-2", registration(ID_B));
    await push.forgetDevice("device-1");
    expect(push.channel.devices.list().map((entry) => entry.deviceId)).toEqual(["device-2"]);
    expect(server.requests.map((request) => request.body["relayId"])).toEqual([ID_A]);
    await push.forgetDevice("device-1");
    expect(server.requests).toHaveLength(1);
  });

  it("forgets the registration even when the relay cannot be reached, and logs it", async () => {
    const { push, logs } = await open();
    push.register("device-1", registration(ID_A));
    server.script.push(relayAnswer(403, "forbidden"));
    await push.forgetDevice("device-1");
    expect(push.channel.devices.list()).toEqual([]);
    expect(logs.join("\n")).toContain("push_relay_unregister_failed");
  });
});
