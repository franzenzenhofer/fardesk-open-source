// "Pair another device" (#96): a paired device opens, polls and closes its own pairing window; the master token still
// reaches every window; a device never reaches a window it did not open; the open is audited with the device's name.
import { afterEach, describe, expect, it } from "vitest";
import { TEST_TOKEN, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { readAudit } from "../audit/store.js";
import { windowIdOf } from "../auth/pairCodes.js";
import { FEATURES } from "../contract/features.js";
import { loginResultSchema, pairCodeResultSchema, pairingPayloadSchema } from "../contract/schema.js";

let daemon: TestDaemon;

afterEach(async () => {
  await daemon.close();
});

const LINK_PREFIX = "fardesk://pair?d=";

async function openWindow(token: string): Promise<ReturnType<typeof pairCodeResultSchema.parse>> {
  const response = await daemon.call("POST", "/v1/auth/pair-code", undefined, token);
  expect(response.status).toBe(200);
  return pairCodeResultSchema.parse(response.json);
}

async function pairDevice(name: string): Promise<string> {
  const { code } = await openWindow(TEST_TOKEN);
  const response = await daemon.call("POST", "/v1/auth/pair", { code, deviceName: name }, null);
  expect(response.status).toBe(200);
  return loginResultSchema.parse(response.json).token;
}

const statusOf = async (token: string, id: string): Promise<number> => (await daemon.call("GET", `/v1/auth/pair-window?window=${id}`, undefined, token)).status;
const closeOf = async (token: string, id: string): Promise<number> => (await daemon.call("POST", `/v1/auth/pair-window/close?window=${id}`, undefined, token)).status;

describe("pair another device", () => {
  it("announces the feature", async () => {
    daemon = await startTestDaemon();
    expect(FEATURES).toContain("pair-other-device");
    const machine = await daemon.call("GET", "/v1/machine");
    expect((machine.json as { features: string[] }).features).toContain("pair-other-device");
  });

  it("lets a paired device open a window whose link names this daemon, poll it and close it", async () => {
    daemon = await startTestDaemon();
    const phone = await pairDevice("Laptop");
    const opened = await openWindow(phone);
    const id = windowIdOf(opened.code);
    expect(opened.link?.startsWith(LINK_PREFIX)).toBe(true);
    const payload = pairingPayloadSchema.parse(JSON.parse(Buffer.from((opened.link ?? "").slice(LINK_PREFIX.length), "base64url").toString("utf8")));
    expect(payload).toMatchObject({ name: "test-mac", url: daemon.url, code: opened.code, hub: false });
    expect(await statusOf(phone, id)).toBe(200);
    expect(await closeOf(phone, id)).toBe(200);
    const status = await daemon.call("GET", `/v1/auth/pair-window?window=${id}`, undefined, phone);
    expect((status.json as { state: string }).state).toBe("closed");
  });

  it("pairs the new device through the code of the opening device and reports its name", async () => {
    daemon = await startTestDaemon();
    const laptop = await pairDevice("Laptop");
    const opened = await openWindow(laptop);
    const paired = await daemon.call("POST", "/v1/auth/pair", { code: opened.code, deviceName: "Second Phone" }, null);
    expect(paired.status).toBe(200);
    const status = await daemon.call("GET", `/v1/auth/pair-window?window=${windowIdOf(opened.code)}`, undefined, laptop);
    expect(status.json).toMatchObject({ state: "paired", paired: { deviceName: "Second Phone" } });
  });

  it("refuses a device on a window that another device or the master token opened", async () => {
    daemon = await startTestDaemon();
    const first = await pairDevice("Laptop");
    const second = await pairDevice("Tablet");
    const own = await openWindow(first);
    const ownId = windowIdOf(own.code);
    expect(await statusOf(second, ownId)).toBe(401);
    expect(await closeOf(second, ownId)).toBe(401);
    expect(await statusOf(first, ownId)).toBe(200);
    const masters = windowIdOf((await openWindow(TEST_TOKEN)).code);
    expect(await statusOf(first, masters)).toBe(401);
    expect(await closeOf(first, masters)).toBe(401);
    expect(await statusOf(first, "f".repeat(64))).toBe(401);
  });

  it("lets the master token read and close the window of a device, and tells the device it was replaced", async () => {
    daemon = await startTestDaemon();
    const laptop = await pairDevice("Laptop");
    const id = windowIdOf((await openWindow(laptop)).code);
    expect(await statusOf(TEST_TOKEN, id)).toBe(200);
    await openWindow(TEST_TOKEN);
    const status = await daemon.call("GET", `/v1/auth/pair-window?window=${id}`, undefined, laptop);
    expect((status.json as { state: string }).state).toBe("cancelled");
    expect(await closeOf(TEST_TOKEN, id)).toBe(200);
  });

  it("writes a pairing_opened audit line that names the device, and one for the master token", async () => {
    daemon = await startTestDaemon();
    const laptop = await pairDevice("Laptop");
    await openWindow(laptop);
    const opened = readAudit(daemon.config.stateDir, null).filter((entry) => entry.event === "pairing_opened");
    expect(opened.map((entry) => entry.deviceName)).toEqual(["master token", "Laptop"]);
    expect(opened.at(-1)).toMatchObject({ method: "POST", route: "/v1/auth/pair-code", result: 200, deviceId: expect.stringMatching(/.+/) as string });
    expect(JSON.stringify(opened)).not.toContain(LINK_PREFIX);
  });

  it("keeps the same rule for the code: a wrong code from a device-opened window still locks it", async () => {
    daemon = await startTestDaemon({ auth: { maxFailures: 50, windowSeconds: 60 } });
    const laptop = await pairDevice("Laptop");
    const id = windowIdOf((await openWindow(laptop)).code);
    for (let attempt = 0; attempt < 5; attempt += 1) await daemon.call("POST", "/v1/auth/pair", { code: "x".repeat(43), deviceName: "x" }, null);
    const status = await daemon.call("GET", `/v1/auth/pair-window?window=${id}`, undefined, laptop);
    expect((status.json as { state: string }).state).toBe("locked");
  });
});
