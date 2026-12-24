import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createClaudeHome } from "../../test/support/claudeHome.js";
import { pairAs } from "../../test/support/auth.js";
import { runCaptured as run, writeCliConfig } from "../../test/support/cliConfig.js";
import { startTestDaemon, writeConfigFile } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { freePort } from "../../test/support/ports.js";
import { MASTER_DEVICE_ID, REGISTRY_FILE, createDeviceRegistry } from "../auth/deviceRegistry.js";
import { pairCodeResultSchema } from "../contract/schema.js";

let daemon: TestDaemon | null = null;

afterEach(async () => {
  await daemon?.close();
  daemon = null;
});

async function bootDaemon(): Promise<{ daemon: TestDaemon; configPath: string }> {
  daemon = await startTestDaemon();
  return { daemon, configPath: writeConfigFile(daemon.config) };
}

describe("devices and revoke through the running daemon", () => {
  it("lists devices as a table, revokes by name, by id and all", async () => {
    const { daemon: running, configPath } = await bootDaemon();
    const alpha = await pairAs(running, "Alpha");
    const beta = await pairAs(running, "Beta");
    await pairAs(running, "Gamma");
    const table = await run(["devices", "--config", configPath]);
    expect(table.code).toBe(0);
    expect(table.out[0]).toMatch(/^NAME\s+ID\s+CREATED\s+LAST SEEN\s+LAST IP\s+PAIRED BY\s+STATE$/);
    expect(table.out.slice(1).map((line) => line.split(/\s+/)[0])).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(table.out[1]).toContain("127.0.0.1");
    expect(table.out[1]).toMatch(/\smaster\s+active$/);
    expect((await run(["revoke", "alpha", "--config", configPath])).out[0]).toContain("revoked 1 device(s)");
    expect((await running.call("GET", "/v1/machine", undefined, alpha.token)).status).toBe(401);
    expect((await run(["revoke", beta.deviceId, "--config", configPath])).code).toBe(0);
    expect((await run(["revoke", "--all", "--config", configPath])).out[0]).toContain("revoked 1 device(s)");
    expect((await run(["devices", "--config", configPath])).out.slice(1).every((line) => line.endsWith("revoked"))).toBe(true);
  });

  it("names the opening device in the table and says how many a revoke took through the pairing chain (SEC-04)", async () => {
    const { daemon: running, configPath } = await bootDaemon();
    const phone = await pairAs(running, "Phone");
    const code = pairCodeResultSchema.parse((await running.call("POST", "/v1/auth/pair-code", undefined, phone.token)).json).code;
    expect((await running.call("POST", "/v1/auth/pair", { code, deviceName: "Laptop" }, null)).status).toBe(200);
    const table = await run(["devices", "--config", configPath]);
    expect(table.out[2]).toMatch(/^Laptop\s.*\sPhone\s+active$/);
    expect((await run(["revoke", "phone", "--config", configPath])).out[0]).toContain("revoked 2 device(s), 1 of them paired through a revoked device;");
  });

  it("needs exactly one of a device or --all, and reports an unknown device", async () => {
    const { configPath } = await bootDaemon();
    expect((await run(["revoke", "--config", configPath])).code).toBe(2);
    expect((await run(["revoke", "x", "--all", "--config", configPath])).code).toBe(2);
    const missing = await run(["revoke", "nobody", "--config", configPath]);
    expect(missing.code).toBe(1);
    expect(missing.err.join("\n")).toContain("404");
  });
});

describe("devices and revoke without a daemon", () => {
  it("read and edit the registry file and say so", async () => {
    const home = createClaudeHome();
    const { path, stateDir } = writeCliConfig({ claudeHome: home.dir, port: await freePort() });
    const open = (): ReturnType<typeof createDeviceRegistry> => createDeviceRegistry({ path: join(stateDir, REGISTRY_FILE), now: () => new Date() });
    open().issue("Phone", "1.1.1.1", { stableId: "node-a", tags: [] }, MASTER_DEVICE_ID);
    const listed = await run(["devices", "--config", path]);
    expect(listed.out[0]).toContain("no daemon answers");
    expect(listed.out[2]).toMatch(/^Phone\s/);
    const revoked = await run(["revoke", "phone", "--config", path]);
    expect(revoked.out[0]).toContain("revoked 1 device(s) in the registry file (no wipe push sent)");
    expect(open().list(null)[0]?.revoked).toBe(true);
    expect((await run(["revoke", "phone", "--config", path])).code).toBe(1);
    home.dispose();
  });

  it("change nothing when the daemon's address could not be found, because it may still be running (L16)", async () => {
    const home = createClaudeHome();
    const { path, stateDir } = writeCliConfig({ claudeHome: home.dir, port: await freePort(), overrides: { bind: { address: "tailscale", port: 17777 } } });
    const open = (): ReturnType<typeof createDeviceRegistry> => createDeviceRegistry({ path: join(stateDir, REGISTRY_FILE), now: () => new Date() });
    open().issue("Phone", "1.1.1.1", { stableId: "node-a", tags: [] }, MASTER_DEVICE_ID);
    const before = readFileSync(path, "utf8");
    const noTailscale = { run: async (): Promise<string> => Promise.reject(new Error("spawn ENOENT")), tailscaleCommands: ["tailscale-missing"] };
    const revoked = await run(["revoke", "phone", "--config", path], noTailscale);
    const rotated = await run(["rotate-token", "--config", path], noTailscale);
    expect([revoked.code, rotated.code]).toEqual([1, 1]);
    expect(revoked.err.join("\n")).toContain("nothing was changed");
    expect(open().list(null)[0]?.revoked).toBe(false);
    expect(readFileSync(path, "utf8")).toBe(before);
    home.dispose();
  });

  it("has no command to set a password any more", async () => {
    const removed = ["set", "password"].join("-");
    const result = await run([removed]);
    expect(result.code).toBe(2);
    expect(result.err.join("\n")).toContain(`unknown command: ${removed}`);
  });
});
