// SEC-04 in the registry: every new device records who opened its pairing window; a revoke takes the device's whole
// pairing chain in one write; an entry from before the field loads and belongs to no chain; a corrupt loop still ends.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { KEY_PREFIX, MASTER_DEVICE_ID, TOMBSTONE_RETENTION_MS, createDeviceRegistry, pairingChain } from "./deviceRegistry.js";
import type { DeviceEntry, DeviceRegistry } from "./deviceRegistry.js";

const NODE = { stableId: "node-p", tags: [] };

type Rig = { path: string; open: () => DeviceRegistry };

function rig(): Rig {
  const path = join(makeTempDir("fdr-chain-"), "auth-devices.json");
  return { path, open: () => createDeviceRegistry({ path, now: () => new Date("2026-12-01T10:00:00.000Z") }) };
}

/** Master pairs Phone; Phone pairs Laptop and Tablet; Laptop pairs Watch. Studio is paired by the master on its own. */
function family(registry: DeviceRegistry): Record<"phone" | "laptop" | "tablet" | "watch" | "studio", DeviceEntry> {
  const phone = registry.issue("Phone", "100.64.0.2", NODE, MASTER_DEVICE_ID).device;
  const laptop = registry.issue("Laptop", "100.64.0.3", NODE, phone.id).device;
  const tablet = registry.issue("Tablet", "100.64.0.4", NODE, phone.id).device;
  const watch = registry.issue("Watch", "100.64.0.5", NODE, laptop.id).device;
  const studio = registry.issue("Studio", "100.64.0.6", NODE, MASTER_DEVICE_ID).device;
  return { phone, laptop, tablet, watch, studio };
}

const activeNames = (registry: DeviceRegistry): string[] => registry.list(null).filter((device) => !device.revoked).map((device) => device.name);
const fileEntries = (path: string): DeviceEntry[] => (JSON.parse(readFileSync(path, "utf8")) as { devices: DeviceEntry[] }).devices;

describe("who opened the window (SEC-04)", () => {
  it("records the master or the opening device on every new entry, keeps it across a restart and lists it", () => {
    const { open } = rig();
    const { phone, laptop } = family(open());
    const reopened = open();
    expect(reopened.entries().find((entry) => entry.id === laptop.id)?.pairedBy).toBe(phone.id);
    expect(reopened.list(null).map((device) => [device.name, device.pairedBy])).toEqual([
      ["Phone", MASTER_DEVICE_ID], ["Laptop", phone.id], ["Tablet", phone.id], ["Watch", laptop.id], ["Studio", MASTER_DEVICE_ID],
    ]);
  });

  it("loads a registry file written before the field: the device is unknown, listed without it, and in no chain", () => {
    const { path, open } = rig();
    const { phone } = family(open());
    const older = fileEntries(path).map((entry): Partial<DeviceEntry> => {
      const copy: Partial<DeviceEntry> = { ...entry };
      delete copy.pairedBy;
      return copy;
    });
    writeFileSync(path, JSON.stringify({ devices: older }));
    const registry = open();
    expect(registry.list(null).every((device) => !("pairedBy" in device))).toBe(true);
    expect(registry.revoke(phone.id, null)).toMatchObject({ revoked: [{ name: "Phone" }], chained: [] });
    expect(activeNames(registry)).toEqual(["Laptop", "Tablet", "Watch", "Studio"]);
  });
});

describe("revoking the chain (SEC-04)", () => {
  it("takes every device the revoked one paired, and theirs, in one write, and says which went through the chain", () => {
    const { path, open } = rig();
    const registry = open();
    const { phone } = family(registry);
    const outcome = registry.revoke(phone.id, null);
    expect(outcome.revoked.map((entry) => entry.name)).toEqual(["Phone", "Laptop", "Tablet", "Watch"]);
    expect(outcome.chained.map((entry) => entry.name)).toEqual(["Laptop", "Tablet", "Watch"]);
    expect(fileEntries(path).filter((entry) => entry.revokedAt === null).map((entry) => entry.name)).toEqual(["Studio"]);
    expect(activeNames(open())).toEqual(["Studio"]);
  });

  it("takes only the part of the chain below a device in the middle, and nothing for a device without pairings", () => {
    const { open } = rig();
    const registry = open();
    const { laptop, studio } = family(registry);
    expect(registry.revoke(laptop.id, null).chained.map((entry) => entry.name)).toEqual(["Watch"]);
    expect(registry.revoke(studio.id, null)).toMatchObject({ revoked: [{ name: "Studio" }], chained: [] });
    expect(activeNames(registry)).toEqual(["Phone", "Tablet"]);
  });

  it("spares the caller and what the caller paired, unless the caller is named itself", () => {
    const { open } = rig();
    const registry = open();
    const { phone, laptop } = family(registry);
    expect(registry.revoke(phone.id, laptop.id).revoked.map((entry) => entry.name)).toEqual(["Phone", "Tablet"]);
    expect(activeNames(registry)).toEqual(["Laptop", "Watch", "Studio"]);
    expect(registry.revoke(laptop.id, laptop.id).revoked.map((entry) => entry.name)).toEqual(["Laptop", "Watch"]);
  });

  it("walks through a revoked device, and a device revoked on its own still takes its chain when named by id", () => {
    const { open } = rig();
    const registry = open();
    const { phone, laptop } = family(registry);
    expect(registry.logout(laptop.id).map((entry) => entry.name)).toEqual(["Laptop"]);
    expect(registry.logout(phone.id).map((entry) => entry.name)).toEqual(["Phone"]);
    expect(activeNames(registry)).toEqual(["Tablet", "Watch", "Studio"]);
    expect(() => registry.revoke("Phone", null)).toThrow(expect.objectContaining({ code: "not_found" }));
    expect(registry.revoke(phone.id, null).chained.map((entry) => entry.name)).toEqual(["Tablet", "Watch"]);
    expect(() => registry.revoke(phone.id, null)).toThrow(expect.objectContaining({ code: "not_found" }));
  });

  it("logs out only the device itself: the devices it paired stay", () => {
    const { open } = rig();
    const registry = open();
    const { phone } = family(registry);
    registry.logout(phone.id);
    expect(activeNames(registry)).toEqual(["Laptop", "Tablet", "Watch", "Studio"]);
  });
});

describe("the keys a hub ordered", () => {
  const order = { keptAs: `${KEY_PREFIX}phone-1`, name: "Phone", node: NODE };

  it("take the devices that were paired with them along, and nobody else", () => {
    const { open } = rig();
    const registry = open();
    registry.issue("Studio", "100.64.0.6", NODE, MASTER_DEVICE_ID);
    registry.issueKey(order);
    const key = registry.entries().find(({ pairedBy }) => pairedBy === order.keptAs);
    const tablet = registry.issue("Tablet", "100.64.0.4", NODE, key?.id ?? "");
    registry.issue("Watch", "100.64.0.5", NODE, tablet.device.id);
    expect(registry.dropKeys((keptAs) => keptAs === order.keptAs).map(({ name }) => name)).toEqual(["Phone", "Tablet", "Watch"]);
    expect(activeNames(open())).toEqual(["Studio"]);
    expect(registry.find(tablet.token)).toEqual({ state: "revoked" });
  });

  it("stay revoked however long ago that was", () => {
    const { path, open } = rig();
    const registry = open();
    registry.issueKey(order);
    registry.revoke("Phone", null);
    const longAgo = new Date(Date.parse("2026-12-01T10:00:00.000Z") - 2 * TOMBSTONE_RETENTION_MS).toISOString();
    writeFileSync(path, JSON.stringify({ devices: fileEntries(path).map((entry) => ({ ...entry, revokedAt: longAgo })) }));
    expect(open().issueKey(order)).toBeNull();
  });
});

describe("old tombstones at start", () => {
  it("keeps signed-out devices past the retention time while a device they paired is active, so revoking the root still reaches it", () => {
    const { path } = rig();
    let now = new Date("2026-12-01T10:00:00.000Z");
    const open = (): DeviceRegistry => createDeviceRegistry({ path, now: () => now });
    const first = open();
    const phone = first.issue("Phone", "100.64.0.2", NODE, MASTER_DEVICE_ID).device;
    const laptop = first.issue("Laptop", "100.64.0.3", NODE, phone.id).device;
    const tablet = first.issue("Tablet", "100.64.0.4", NODE, laptop.id).device;
    first.issue("Watch", "100.64.0.5", NODE, tablet.id);
    const studio = first.issue("Studio", "100.64.0.6", NODE, MASTER_DEVICE_ID).device;
    for (const id of [laptop.id, tablet.id, studio.id]) first.logout(id);
    now = new Date(now.getTime() + TOMBSTONE_RETENTION_MS + 1000);
    const reopened = open();
    expect(fileEntries(path).map((entry) => entry.name)).toEqual(["Phone", "Laptop", "Tablet", "Watch"]);
    expect(reopened.revoke(phone.id, null).chained.map((entry) => entry.name)).toEqual(["Watch"]);
    expect(activeNames(open())).toEqual([]);
  });
});

describe("the walk", () => {
  const entry = (id: string, pairedBy?: string): DeviceEntry => ({
    id, name: id, tokenHash: "0".repeat(64), createdAt: "2026-12-01T10:00:00.000Z", lastSeenAt: null, lastIp: null, stableId: "node-p", tags: [],
    revokedAt: null, apnsToken: null, apnsEnvironment: null, ...(pairedBy === undefined ? {} : { pairedBy }),
  });

  it("ends on a corrupt file whose pairings form a loop, and on a device that names itself", () => {
    const looped = [entry("a", "c"), entry("b", "a"), entry("c", "b"), entry("d", "d"), entry("e", "d")];
    expect(pairingChain(looped, ["a"], null)).toEqual(["b", "c"]);
    expect(pairingChain(looped, ["d"], null)).toEqual(["e"]);
  });

  it("never treats the master as a device, even when an entry carries its id", () => {
    expect(pairingChain([entry(MASTER_DEVICE_ID, "x"), entry("y", MASTER_DEVICE_ID)], ["x"], null)).toEqual([MASTER_DEVICE_ID]);
  });

  it("revokes a corrupt loop in the registry once and stops", () => {
    const { path, open } = rig();
    writeFileSync(path, JSON.stringify({ devices: [entry("a", "b"), entry("b", "a")] }));
    expect(open().revoke("a", null)).toMatchObject({ revoked: [{ id: "a" }, { id: "b" }], chained: [{ id: "b" }] });
  });
});
