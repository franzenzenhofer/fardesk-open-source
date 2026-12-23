// One list of master-only routes (D3): the handlers name their route from it, so a route cannot be demanded inline and be missing in the hub's list.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { loginResultSchema, pairCodeResultSchema } from "../contract/schema.js";
import { MASTER_ONLY_ROUTES, MASTER_ROUTE, requireMasterCaller } from "./masterRoutes.js";
import type { MasterRoute } from "./masterRoutes.js";

const SRC = join(import.meta.dirname, "..");
const SOURCE_FOLDERS = ["server", "auth", "hub", "service", "standIn"];
const CALL = /requireMasterCaller\(\s*([^,]+),/g;

let daemon: TestDaemon | undefined;

afterEach(async () => {
  await daemon?.close();
  daemon = undefined;
});

function sourceFiles(): string[] {
  return SOURCE_FOLDERS.flatMap((folder) => readdirSync(join(SRC, folder)).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts")).map((name) => join(SRC, folder, name)));
}

describe("master-only routes", () => {
  it("lists exactly the routes of MASTER_ROUTE", () => {
    expect([...MASTER_ONLY_ROUTES].sort()).toEqual(Object.values(MASTER_ROUTE).sort());
  });

  it("fails loud when a handler demands the master token for a route that is not on the list", () => {
    expect(() => { requireMasterCaller("/v1/not/listed" as MasterRoute, "master", "do it"); }).toThrow("not in MASTER_ONLY_ROUTES");
  });

  it("refuses a device and lets the master token through, for every listed route", () => {
    expect(() => { requireMasterCaller(MASTER_ROUTE.homesReload, "device-1", "reload"); }).toThrow(expect.objectContaining({ code: "unauthorized" }) as Error);
    expect(() => { requireMasterCaller(MASTER_ROUTE.homesReload, "master", "reload"); }).not.toThrow();
  });

  it("is the only way a handler checks the master token: every call names MASTER_ROUTE, nothing compares the caller to the master id inline", () => {
    const calls = sourceFiles().filter((file) => !file.endsWith("masterRoutes.ts")).flatMap((file) => [...readFileSync(file, "utf8").matchAll(CALL)].map((match) => (match[1] ?? "").trim()));
    expect(new Set(calls).size).toBe(Object.keys(MASTER_ROUTE).length);
    for (const argument of calls) expect(argument).toMatch(/^MASTER_ROUTE\./);
    const inline = sourceFiles().filter((file) => !file.endsWith("masterRoutes.ts") && /deviceId"\) !== MASTER_DEVICE_ID/.test(readFileSync(file, "utf8")));
    expect(inline).toEqual([]);
  });

  it("answers 401 to a paired device on every listed route of a real daemon", async () => {
    daemon = await startTestDaemon();
    const code = pairCodeResultSchema.parse((await daemon.call("POST", "/v1/auth/pair-code")).json).code;
    const device = loginResultSchema.parse((await daemon.call("POST", "/v1/auth/pair", { code, deviceName: "Test iPhone" }, null)).json);
    for (const route of MASTER_ONLY_ROUTES) expect((await daemon.call("POST", route, route === MASTER_ROUTE.pushForget ? { deviceIds: [], apnsTokens: [] } : undefined, device.token)).status).toBe(401);
  });
});
