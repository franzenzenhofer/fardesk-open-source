import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTestApnsClient, startApnsServer } from "../../test/support/apnsServer.js";
import type { ApnsTestServer } from "../../test/support/apnsServer.js";
import { startTestDaemon, testConfig, writeConfigFile } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { createClaudeHome } from "../../test/support/claudeHome.js";
import { trackHomes } from "../../test/support/trackedHomes.js";
import { makeTempDir, sleep, waitUntil } from "../../test/support/env.js";
import { freePort } from "../../test/support/ports.js";
import { fireHook, hookFixtureText, seedHookSession } from "../../test/support/hookSession.js";
import { createLogger } from "../core/log.js";
import { buildHookCommand } from "../agents/claude/hooks/command.js";
import { runHook } from "../../test/support/hookRun.js";
import { FardeskError } from "../core/errors.js";
import { hookSocket } from "../../test/support/daemon.js";
import { createRealOwned } from "../agents/claude/service/ownedFactory.js";
import { hasStateMarker } from "../config/stateMarker.js";
import { makePublisherKeyPair } from "../update/publisherKey.js";
import { createServices } from "./services.js";

let daemon: TestDaemon | null = null;
let apnsServer: ApnsTestServer | null = null;

afterEach(async () => {
  await daemon?.close();
  await apnsServer?.stop();
  daemon = null;
  apnsServer = null;
});

const DEVICE = { apnsToken: "ef".repeat(32), environment: "sandbox", name: "iPhone", notifications: ["done", "permission"] };

async function bootWithApns(logLines: string[] = [], content: "generic" | "full" = "full"): Promise<TestDaemon> {
  apnsServer = await startApnsServer();
  const apns = createTestApnsClient(apnsServer);
  const log = createLogger((line) => logLines.push(line), () => new Date());
  daemon = await startTestDaemon({ push: { content } }, { apns, log, doneDelayMs: 0 });
  await daemon.call("POST", "/v1/devices", DEVICE);
  return daemon;
}

function sentAlert(index: number): { title: string; body: string; category: string } {
  const payload = JSON.parse(apnsServer?.requests[index]?.body ?? "{}") as { aps: { alert: { title: string; body: string }; category: string } };
  return { ...payload.aps.alert, category: payload.aps.category };
}

describe("hook events", () => {
  it("pushes a done notification for a Stop hook with the last assistant message", async () => {
    const booted = await bootWithApns();
    await seedHookSession(booted, { status: "idle" });
    const run = await fireHook(booted, "Stop.json");
    expect(run.code).toBe(0);
    await waitUntil(() => (apnsServer?.requests.length ?? 0) === 1);
    expect(sentAlert(0)).toMatchObject({ category: "DONE", body: expect.stringContaining("touch a1.txt") as string });
    expect(sentAlert(0).title).toBe(booted.services.sessions()[0]?.title);
  });

  it("pushes only a generic line by default: no session title or assistant text reaches APNs", async () => {
    const booted = await bootWithApns([], "generic");
    await seedHookSession(booted, { status: "idle" });
    expect((await fireHook(booted, "Stop.json")).code).toBe(0);
    await waitUntil(() => (apnsServer?.requests.length ?? 0) === 1);
    expect(sentAlert(0)).toEqual({ title: "Fardesk", body: "A session on test-mac is done", category: "DONE" });
    expect(apnsServer?.requests[0]?.body).not.toContain("touch a1.txt");
  });

  it("pushes nothing for a Stop of a session it does not know (a Claude process outside its Claude homes)", async () => {
    const booted = await bootWithApns();
    await runHook(buildHookCommand(hookSocket(booted), 5), '{"session_id":"unknown-session","hook_event_name":"Stop"}');
    await sleep(300);
    expect(apnsServer?.requests ?? []).toHaveLength(0);
  });

  it("refreshes the session list at once on SessionStart and SessionEnd", async () => {
    daemon = await startTestDaemon({ intervals: { registryPollMs: 600_000, transcriptPollMs: 50, pingMs: 60_000 } });
    const sessionId = "efefefef-efef-4fef-8fef-efefefefefef";
    daemon.home.addRegistry({ fixture: "idle", sessionId });
    expect(daemon.services.sessions()).toEqual([]);
    await fireHook(daemon, "SessionStart.json");
    expect(daemon.services.sessions().map((session) => session.id)).toEqual([sessionId]);
    daemon.home.removeRegistry(daemon.services.sessions()[0]?.pid ?? 0);
    await fireHook(daemon, "SessionEnd-other.json");
    expect(daemon.services.sessions()).toEqual([]);
  });

  it("ignores events it does not handle and permission requests without a tool", async () => {
    const lines: string[] = [];
    daemon = await startTestDaemon({}, { log: createLogger((line) => lines.push(line), () => new Date()) });
    expect(await fireHook(daemon, "Notification.json")).toMatchObject({ code: 0, stdout: "" });
    const incomplete = await runHook(buildHookCommand(hookSocket(daemon), 5), '{"session_id":"s","hook_event_name":"PermissionRequest"}');
    expect(incomplete).toMatchObject({ code: 0, stdout: "" });
    expect(lines.some((line) => line.includes("hook_permission_request_incomplete"))).toBe(true);
    expect(hookFixtureText("Notification.json")).toContain("Notification");
  });
});

describe("startup", () => {
  // A failing test still disposes its home: the live children of a home must not outlive the test.
  const homes = trackHomes();
  afterEach(() => { homes.disposeAll(); });

  it("builds the APNs client from the config and closes it with the services", async () => {
    const keyPath = join(makeTempDir(), "AuthKey.p8");
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    writeFileSync(keyPath, privateKey.export({ type: "pkcs8", format: "pem" }));
    // The push mode follows the client: "direct" only with an APNs client of its own, "relay" without one.
    const modeWith = async (apns: Record<string, string> | null): Promise<string | undefined> => {
      const config = testConfig(homes.newHome(), await freePort(), { apns });
      const services = await createServices(config, { createOwned: createRealOwned, configPath: writeConfigFile(config), log: createLogger(() => undefined, () => new Date()) });
      const mode = services.machine().pushMode;
      await services.close();
      return mode;
    };
    expect(await modeWith({ keyPath, keyId: "KEY1234567", teamId: "TEAM123456", topic: "com.example.fardesk" })).toBe("direct");
    expect(await modeWith(null)).toBe("relay");
  });

  it("marks its state folder as Fardesk's own, so that an uninstall may remove it (finding N-8)", async () => {
    const home = createClaudeHome();
    const config = testConfig(home, await freePort(), { stateDir: join(makeTempDir(), "state") });
    const services = await createServices(config, { createOwned: createRealOwned, configPath: writeConfigFile(config), log: createLogger(() => undefined, () => new Date()) });
    expect(hasStateMarker(config.stateDir)).toBe(true);
    await services.close();
    home.dispose();
  });

  it("warns once at start while no publisher key is trusted, so signing that enforces nothing is never silent (N-1)", async () => {
    const home = createClaudeHome();
    // `publisherKeys` stands in for the source's list, so the test never depends on the real publisher key.
    const start = async (trustedKeys: string[], publisherKeys: string[]): Promise<string[]> => {
      const lines: string[] = [];
      const config = testConfig(home, await freePort(), { update: { trustedKeys } });
      const services = await createServices(config, { createOwned: createRealOwned, configPath: writeConfigFile(config), log: createLogger((line) => lines.push(line), () => new Date()), publisherKeys });
      await services.close();
      return lines.filter((line) => line.includes("update_signing_off"));
    };
    const off = await start([], []);
    expect(off).toHaveLength(1);
    expect(JSON.parse(off[0] ?? "{}")).toMatchObject({ level: "warn", msg: "update_signing_off", detail: expect.stringContaining("installs unsigned release packages") as string });
    expect(await start([makePublisherKeyPair().publicLine], [])).toEqual([]);
    expect(await start([], [makePublisherKeyPair().publicLine]), "a key in the source's list alone turns signing on").toEqual([]);
    home.dispose();
  });

  it("releases what it built when a later step fails", async () => {
    const home = createClaudeHome();
    const config = testConfig(home, await freePort(), { stateDir: join(makeTempDir(), "x".repeat(120)) });
    await expect(createServices(config, { createOwned: createRealOwned, configPath: writeConfigFile(config), log: createLogger(() => undefined, () => new Date()) })).rejects.toThrow();
    home.dispose();
  });

  it("refuses to build owned sessions without a Claude home", async () => {
    const home = createClaudeHome();
    const config = testConfig(home, await freePort(), { claudeHomes: [] });
    await expect(createServices(config, { createOwned: createRealOwned, configPath: writeConfigFile(config) })).rejects.toThrow(FardeskError);
    home.dispose();
  });
});
