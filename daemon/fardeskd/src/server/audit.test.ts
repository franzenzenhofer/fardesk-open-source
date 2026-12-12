import * as realFs from "node:fs";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pairAs } from "../../test/support/auth.js";
import { TEST_TOKEN, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { makeTempDir, waitUntil } from "../../test/support/env.js";
import { HOOK_SESSION_ID, fireHook, pendingRequestId, seedHookSession } from "../../test/support/hookSession.js";
import { AUDIT_FILE, UNAUTHENTICATED_AUDIT_FILE, auditEntrySchema, createAuditLog, readAudit } from "../audit/store.js";
import type { AuditEntry, AuditFiles } from "../audit/store.js";
import { createLogger } from "../core/log.js";
import { ACTING_DEVICE_HEADER } from "./context.js";

const RECORDS = 50;
/** mkdir, exists, chmod and stat, once per file. */
const SETUP_CALLS = 4;

let daemon: TestDaemon;

afterEach(async () => {
  await daemon.close();
});

const auditLines = (): AuditEntry[] => readAudit(daemon.config.stateDir, null);

describe("audit log through the HTTP API", () => {
  it("writes one line each for a message, a permission decision and a failed pairing, with the right device id and no message text", async () => {
    daemon = await startTestDaemon();
    await seedHookSession(daemon);
    const phone = await pairAs(daemon, "Test iPhone");
    const hook = fireHook(daemon, "PermissionRequest-bash.json");
    const requestId = await pendingRequestId(daemon, "permission");
    const secret = "do-not-log-this-prompt-text";
    await daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/message`, { text: secret }, phone.token);
    expect((await daemon.call("POST", `/v1/sessions/${HOOK_SESSION_ID}/permission/${requestId}`, { decision: "allow" }, phone.token)).status).toBe(200);
    await hook;
    const failed = await daemon.call("POST", "/v1/auth/pair", { code: "x".repeat(43), deviceName: "Intruder" }, null);
    expect(failed.status).toBe(401);

    const lines = auditLines();
    const byRoute = (route: string): AuditEntry[] => lines.filter((entry) => entry.route === route);
    const [message] = byRoute("/v1/sessions/:id/message");
    expect(byRoute("/v1/sessions/:id/message")).toHaveLength(1);
    expect(message).toMatchObject({ event: "request", deviceId: phone.deviceId, method: "POST", sessionId: HOOK_SESSION_ID });
    const decisions = byRoute("/v1/sessions/:id/permission/:rid");
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({ event: "request", deviceId: phone.deviceId, sessionId: HOOK_SESSION_ID, result: 200 });
    const logins = lines.filter((entry) => entry.event === "pairing_failed");
    expect(logins).toHaveLength(1);
    expect(logins[0]).toMatchObject({ deviceId: null, route: "/v1/auth/pair", result: 401, ip: "127.0.0.1" });
    expect(readFileSync(join(daemon.config.stateDir, AUDIT_FILE), "utf8")).not.toContain(secret);
    expect(statSync(join(daemon.config.stateDir, AUDIT_FILE)).mode & 0o777).toBe(0o600);
  });

  it("does not log plain reads, and logs a rejected bearer with no device id", async () => {
    daemon = await startTestDaemon();
    await daemon.call("GET", "/v1/machine");
    await daemon.call("POST", "/v1/sessions/nope/mute", { muted: true }, "w".repeat(48));
    await waitUntil(() => auditLines().length === 1);
    expect(auditLines()[0]).toMatchObject({ deviceId: null, method: "POST", result: 401, sessionId: "nope" });
  });
});

describe("audit failures and forwarded requests", () => {
  it("keeps the real answer when the audit row cannot be written (the pairing code is spent, the caller must still get its answer)", async () => {
    daemon = await startTestDaemon();
    mkdirSync(join(daemon.config.stateDir, AUDIT_FILE));
    const response = await daemon.call("POST", "/v1/auth/pair-code");
    expect(response.status).toBe(200);
  });

  it("records the paired device behind a hub-forwarded request next to the master token", async () => {
    daemon = await startTestDaemon();
    const response = await daemon.fetch("/v1/sessions/nope/mute", {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_TOKEN}`, "content-type": "application/json", [ACTING_DEVICE_HEADER]: "dev_phone" },
      body: JSON.stringify({ muted: true }),
    });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(auditLines()).toEqual([expect.objectContaining({ deviceId: "master", actingDevice: "dev_phone", sessionId: "nope" })]);
  });
});

describe("audit store", () => {
  it("rotates at a fixed size and reads the rotated file first, filtered by --since", () => {
    const stateDir = makeTempDir("fd-audit-");
    let now = new Date("2026-11-17T10:00:00.000Z");
    const log = createAuditLog({ stateDir, now: () => now, maxBytes: 600 });
    const input = { event: "request" as const, deviceId: "dev_1", method: "POST", route: "/v1/sessions/:id/stop", sessionId: "s1", result: 200, ip: "100.64.0.9" };
    for (let index = 0; index < 10; index += 1) {
      now = new Date(now.getTime() + 60_000);
      log.record(input);
    }
    const all = readAudit(stateDir, null);
    expect(all.length).toBeGreaterThanOrEqual(4);
    expect(all.length).toBeLessThan(10);
    expect(statSync(join(stateDir, AUDIT_FILE)).size).toBeLessThan(600 + 200);
    expect(statSync(join(stateDir, `${AUDIT_FILE}.1`)).size).toBeGreaterThan(0);
    expect(all.map((entry) => entry.time)).toEqual([...all.map((entry) => entry.time)].sort());
    for (const entry of all) auditEntrySchema.parse(entry);
    const recent = readAudit(stateDir, new Date("2026-11-17T10:09:00.000Z"));
    expect(recent.map((entry) => entry.time)).toEqual(["2026-11-17T10:09:00.000Z", "2026-11-17T10:10:00.000Z"]);
  });

  it("makes one file call per record after the first: folder and mode are set once per file", () => {
    const stateDir = makeTempDir("fd-audit-");
    const counts = new Map<string, number>();
    const counted = <Name extends keyof AuditFiles>(name: Name): AuditFiles[Name] =>
      ((...args: unknown[]): unknown => {
        counts.set(name, (counts.get(name) ?? 0) + 1);
        return (realFs[name] as (...rest: unknown[]) => unknown)(...args);
      }) as AuditFiles[Name];
    const files: AuditFiles = {
      appendFileSync: counted("appendFileSync"),
      chmodSync: counted("chmodSync"),
      existsSync: counted("existsSync"),
      mkdirSync: counted("mkdirSync"),
      renameSync: counted("renameSync"),
      statSync: counted("statSync"),
    };
    const lax = join(stateDir, AUDIT_FILE);
    writeFileSync(lax, "", { mode: 0o644 });
    const log = createAuditLog({ stateDir, files });
    const input = { event: "request" as const, deviceId: "dev_1", method: "POST", route: "/v1/sessions/:id/stop", sessionId: "s1", result: 200, ip: "100.64.0.9" };
    for (let index = 0; index < RECORDS; index += 1) log.record(input);
    const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
    expect(counts.get("appendFileSync")).toBe(RECORDS);
    expect(total).toBeLessThanOrEqual(RECORDS + SETUP_CALLS);
    expect(counts.get("mkdirSync")).toBe(1);
    expect(counts.get("chmodSync")).toBe(1);
    expect(statSync(lax).mode & 0o777).toBe(0o600);
    expect(readAudit(stateDir, null)).toHaveLength(RECORDS);
  });

  it("keeps the authenticated trail when a caller without a valid bearer floods the log", () => {
    const stateDir = makeTempDir("fd-audit-");
    let now = new Date("2026-11-17T10:00:00.000Z");
    const log = createAuditLog({ stateDir, now: () => now, maxBytes: 600 });
    log.record({ event: "request", deviceId: "dev_1", method: "POST", route: "/v1/sessions/:id/stop", sessionId: "s1", result: 200, ip: "100.64.0.9" });
    for (let index = 0; index < 200; index += 1) {
      now = new Date(now.getTime() + 1000);
      log.record({ event: "pairing_failed", deviceId: null, method: "POST", route: "/v1/auth/pair", sessionId: null, result: 401, ip: "100.64.0.66" });
    }
    now = new Date(now.getTime() + 1000);
    log.record({ event: "request", deviceId: "dev_1", method: "POST", route: "/v1/sessions/:id/mute", sessionId: "s1", result: 200, ip: "100.64.0.9" });
    const all = readAudit(stateDir, null);
    expect(all.filter((entry) => entry.deviceId === "dev_1").map((entry) => entry.route)).toEqual(["/v1/sessions/:id/stop", "/v1/sessions/:id/mute"]);
    expect(all.some((entry) => entry.event === "pairing_failed")).toBe(true);
    expect(all.map((entry) => entry.time)).toEqual([...all.map((entry) => entry.time)].sort());
    expect(statSync(join(stateDir, UNAUTHENTICATED_AUDIT_FILE)).mode & 0o777).toBe(0o600);
  });

  it("reads past a torn line and a row of a newer daemon, and says in the log how many lines it skipped", () => {
    const stateDir = makeTempDir("fd-audit-");
    const row = { event: "request", deviceId: "dev_1", method: "POST", route: "/v1/sessions/:id/stop", sessionId: "s1", result: 200, ip: "100.64.0.9" };
    const lines = [
      JSON.stringify({ time: "2026-11-17T10:00:00.000Z", ...row }),
      '{"time":"2026-11-17T10:01:00.000Z","event":"req',
      JSON.stringify({ time: "2026-11-17T10:02:00.000Z", ...row, laterField: "from a newer daemon" }),
    ];
    writeFileSync(join(stateDir, AUDIT_FILE), `${lines.join("\n")}\n`);
    const logged: string[] = [];
    const all = readAudit(stateDir, null, createLogger((line) => logged.push(line), () => new Date("2026-12-10T08:00:00.000Z")));
    expect(all.map((entry) => entry.time)).toEqual(["2026-11-17T10:00:00.000Z", "2026-11-17T10:02:00.000Z"]);
    expect(logged).toEqual([expect.stringContaining('"msg":"audit_lines_skipped"') as string]);
    expect(logged[0]).toContain('"skipped":1');
  });
});
