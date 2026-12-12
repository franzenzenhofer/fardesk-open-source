// The auth service on real files and a real (fake) `tailscale` executable: a whois answer held back while a revoke or
// a rotation finishes, a registry write that fails once, a push store whose first removal fails.
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writeConfigFile } from "../../test/support/daemon.js";
import { makeTempDir, waitUntil } from "../../test/support/env.js";
import { SELF_ADDRESS, createFakeTailscale } from "../../test/support/fakeTailscale.js";
import { createAuditLog } from "../audit/store.js";
import { runCommand } from "../config/bind.js";
import type { RunCommand } from "../config/bind.js";
import { configSchema } from "../config/config.js";
import { macosMachine } from "../contract/fixturesSessions.js";
import { createLogger } from "../core/log.js";
import { createDeviceStore } from "../push/deviceStore.js";
import type { DeviceStore } from "../push/deviceStore.js";
import { MASTER_DEVICE_ID, REGISTRY_FILE, createDeviceRegistry } from "./deviceRegistry.js";
import type { DeviceRegistry } from "./deviceRegistry.js";
import { createAuthService } from "./service.js";
import type { AuthService } from "./service.js";

const PHONE = "100.64.0.7";
const PHONE_NODE = { stableId: `stable-${PHONE}`, tags: [] };
const MASTER = "s".repeat(48);
const LOCAL = "127.0.0.1";
const READ_ONLY = 0o500;
const WRITABLE = 0o700;

/** A command runner that holds every `whois` back while `hold` is on, like a slow Tailscale. */
type HeldWhois = { run: RunCommand; hold: () => void; release: () => void; waiting: () => number };

function heldWhois(): HeldWhois {
  let gate: Promise<void> | null = null;
  let open = (): void => undefined;
  let waiting = 0;
  return {
    run: async (command, args): Promise<string> => {
      if (args[0] === "whois" && gate !== null) {
        waiting += 1;
        await gate;
      }
      return runCommand(command, args);
    },
    hold: (): void => {
      gate = new Promise((resolve) => { open = resolve; });
    },
    release: (): void => {
      gate = null;
      open();
    },
    waiting: () => waiting,
  };
}

type Rig = { auth: AuthService; registry: DeviceRegistry; whois: HeldWhois; lines: string[]; registryDir: string; pushPath: string };

function rig(pushDevices?: (store: DeviceStore) => DeviceStore): Rig {
  const stateDir = makeTempDir("fda-");
  const tailscale = createFakeTailscale(SELF_ADDRESS);
  tailscale.setDevice(SELF_ADDRESS, { name: "studio.example.ts.net", login: "owner@example.com" });
  tailscale.setDevice(PHONE, { name: "phone.example.ts.net", login: "owner@example.com" });
  const config = configSchema.parse({ name: "Studio", token: MASTER, bind: { address: LOCAL, port: 4780 }, stateDir });
  const registryDir = join(stateDir, "registry");
  mkdirSync(registryDir);
  const registry = createDeviceRegistry({ path: join(registryDir, REGISTRY_FILE), now: () => new Date() });
  const pushPath = join(stateDir, "devices.json");
  const store = createDeviceStore(pushPath, () => new Date());
  const whois = heldWhois();
  const lines: string[] = [];
  const log = createLogger((line) => lines.push(line), () => new Date());
  const auth = createAuthService({
    config, configPath: writeConfigFile(config), registry, pushDevices: pushDevices === undefined ? store : pushDevices(store),
    relay: { forgetDevice: async () => Promise.resolve() }, apns: null, machine: () => macosMachine, run: whois.run,
    tailscaleCommands: [tailscale.binary], log, audit: createAuditLog({ stateDir }), now: () => Date.now(),
  });
  return { auth, registry, whois, lines, registryDir, pushPath };
}

/** Starts `authenticate` with Tailscale held back and returns once the whois is waiting. */
async function heldCall(target: Rig, token: string, ip: string): Promise<{ pending: Promise<unknown> }> {
  target.whois.hold();
  const pending = target.auth.authenticate(token, ip, true);
  await waitUntil(() => target.whois.waiting() > 0);
  // Wrapped: an async function that returned the promise itself would wait for it.
  return { pending };
}

describe("authenticate checks the token again after asking Tailscale", () => {
  it("refuses a pending call whose device was revoked while Tailscale was asked", async () => {
    const target = rig();
    const { token, device } = target.registry.issue("Phone", PHONE, PHONE_NODE, MASTER_DEVICE_ID);
    expect(await target.auth.authenticate(token, PHONE, true)).toEqual({ state: "ok", deviceId: device.id });
    const { pending } = await heldCall(target, token, PHONE);
    await target.auth.revoke({ device: device.id }, { deviceId: MASTER_DEVICE_ID, ip: LOCAL });
    target.whois.release();
    expect(await pending).toEqual({ state: "revoked" });
  });

  it("refuses a pending call with the master token that was rotated while Tailscale was asked", async () => {
    const target = rig();
    const { pending } = await heldCall(target, MASTER, SELF_ADDRESS);
    target.auth.rotateToken(MASTER_DEVICE_ID);
    target.whois.release();
    expect(await pending).toEqual({ state: "unknown" });
  });
});

describe("pairing with a registry that cannot be written", () => {
  it("keeps the code when the new device could not be written, and pairs it once after the write works again", async () => {
    const target = rig();
    const { code } = await target.auth.openPairWindow(MASTER_DEVICE_ID, { ip: LOCAL, address: LOCAL }, "this-machine");
    chmodSync(target.registryDir, READ_ONLY);
    try {
      await expect(target.auth.pair({ code, deviceName: "Phone" }, LOCAL)).rejects.toThrow(/EACCES/u);
    } finally {
      chmodSync(target.registryDir, WRITABLE);
    }
    expect(target.registry.entries()).toEqual([]);
    const login = await target.auth.pair({ code, deviceName: "Phone" }, LOCAL);
    expect(target.registry.find(login.token).state).toBe("ok");
    await expect(target.auth.pair({ code, deviceName: "Tablet" }, LOCAL)).rejects.toMatchObject({ code: "unauthorized" });
    expect(target.registry.entries().map((entry) => entry.name)).toEqual(["Phone"]);
  });
});

/** The real push store, except that its first removal fails like a full disk. */
function failingFirstRemoval(store: DeviceStore): DeviceStore {
  let failed = false;
  return {
    ...store,
    remove(apnsToken): void {
      if (!failed) {
        failed = true;
        throw new Error("disk full");
      }
      store.remove(apnsToken);
    },
  };
}

const registration = (apnsToken: string): Parameters<DeviceStore["upsert"]>[0] => ({ apnsToken, environment: "production", name: "Phone", notifications: [] });

describe("retiring a device when one cleanup step fails", () => {
  it("still removes the other registrations, tells the listeners, logs the failure and reports it", () => {
    const target = rig(failingFirstRemoval);
    const store = createDeviceStore(target.pushPath, () => new Date());
    const { device } = target.registry.issue("Phone", PHONE, PHONE_NODE, MASTER_DEVICE_ID);
    target.registry.attachPush(device.id, "a".repeat(64), "production");
    store.upsert(registration("a".repeat(64)), device.id);
    store.upsert(registration("b".repeat(64)), device.id);
    const retired: string[] = [];
    target.auth.onRetired((devices) => retired.push(...devices.map((entry) => entry.id)));
    expect(() => { target.auth.logout(device.id, { apnsToken: null }); }).toThrow(expect.objectContaining({ code: "internal" }));
    expect(store.list()).toEqual([]);
    expect(retired).toEqual([device.id]);
    expect(target.lines.some((line) => line.includes("retire_step_failed") && line.includes("disk full"))).toBe(true);
  });
});
