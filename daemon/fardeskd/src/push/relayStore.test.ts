import { statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import type { PushRelayRequest } from "../contract/schema.js";
import { createRelayDeviceStore } from "./relayStore.js";

const NOW = new Date("2026-11-24T10:00:00.000Z");
const LATER = new Date("2026-11-25T10:00:00.000Z");

const registration = (relayId: string, notifications: PushRelayRequest["notifications"] = ["permission"]): PushRelayRequest => ({
  relayUrl: "https://relay.example.com",
  relayId,
  sendSecret: "s".repeat(43),
  key: "k".repeat(43),
  notifications,
});

const ID_A = "a".repeat(22);
const ID_B = "b".repeat(22);

describe("relay device store", () => {
  it("lists nothing before the first registration", () => {
    expect(createRelayDeviceStore(join(makeTempDir(), "push-relay.json"), () => NOW).list()).toEqual([]);
  });

  it("adds, replaces by relay id, removes and persists across instances", () => {
    const path = join(makeTempDir(), "push-relay.json");
    const store = createRelayDeviceStore(path, () => NOW);
    store.upsert("device-1", registration(ID_A));
    store.upsert("device-2", registration(ID_B));
    createRelayDeviceStore(path, () => LATER).upsert("device-1", registration(ID_A, ["done"]));
    expect(store.list().map((entry) => [entry.relayId, entry.deviceId, entry.notifications, entry.registeredAt])).toEqual([
      [ID_B, "device-2", ["permission"], NOW.toISOString()],
      [ID_A, "device-1", ["done"], LATER.toISOString()],
    ]);
    expect(store.removeWhere((entry) => entry.deviceId === "device-1").map((entry) => entry.relayId)).toEqual([ID_A]);
    expect(store.removeWhere(() => false)).toEqual([]);
    expect(store.list().map((entry) => entry.relayId)).toEqual([ID_B]);
  });

  it("keeps the send secret and the key in a private file", () => {
    const path = join(makeTempDir(), "private", "push-relay.json");
    createRelayDeviceStore(path, () => NOW).upsert("device-1", registration(ID_A));
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });
});
