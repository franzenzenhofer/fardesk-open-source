// A member's pairing window opens on the hub: the phone gets the hub's payload (`hub: true`) and every machine from one
// scan, and the code is redeemed on the hub. Two real daemons on loopback; the member names the hub in `hubUrl`.
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TEST_TOKEN, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { freePort } from "../../test/support/ports.js";
import { captureIo, runPairCli, waitUntil, writeConfigFile } from "../../test/support/pairCli.js";
import type { CapturedIo } from "../../test/support/pairCli.js";
import { windowIdOf } from "../auth/pairCodes.js";
import { readConfigFile } from "../config/config.js";
import { authDeviceListSchema, loginResultSchema, pairCodeResultSchema, pairingPayloadSchema } from "../contract/schema.js";

const LINK_PREFIX = "fardesk://pair?d=";
const MEMBER_TOKEN = "m".repeat(48);
const MEMBER_PATH = "/v1/hub/member-pair-code";
const TAILNET_HUB = "100.64.0.1";

let member: TestDaemon;
let hub: TestDaemon;
let hubPort: number;

type Rig = { hubPeerUrl?: string; hubPeerToken?: string; memberHubUrl?: string };

async function startHubOn(rig: Rig): Promise<void> {
  hub = await startTestDaemon({
    bind: { address: "127.0.0.1", port: hubPort },
    name: "Studio",
    hub: { enabled: true, probeMs: 200 },
    peers: [{ name: "Laptop", url: rig.hubPeerUrl ?? member.url }],
    coordinator: { peerTokens: { Laptop: rig.hubPeerToken ?? MEMBER_TOKEN } },
  });
}

/** Both ports are chosen first, because each daemon's config names the other one's address. */
async function startRig(rig: Rig = {}): Promise<void> {
  const memberPort = await freePort();
  hubPort = await freePort();
  member = await startTestDaemon({ bind: { address: "127.0.0.1", port: memberPort }, name: "Laptop", token: MEMBER_TOKEN, hubAddress: TAILNET_HUB, hubUrl: rig.memberHubUrl ?? `http://127.0.0.1:${hubPort}` });
  await startHubOn(rig);
}

afterEach(async () => {
  await hub.close();
  await member.close();
});

const payloadOf = (link: string): ReturnType<typeof pairingPayloadSchema.parse> =>
  pairingPayloadSchema.parse(JSON.parse(Buffer.from(link.slice(LINK_PREFIX.length), "base64url").toString("utf8")));

const linkOf = (io: CapturedIo): string => io.out.find((line) => line.startsWith(LINK_PREFIX)) ?? "";

async function startPair(extra: string[] = []): Promise<{ io: CapturedIo; done: Promise<number> }> {
  const io = captureIo();
  const done = runPairCli([...extra, "--config", writeConfigFile(member.config)], io);
  await Promise.race([waitUntil(() => linkOf(io) !== ""), done.then(() => undefined)]);
  return { io, done };
}

const redeemOnHub = async (code: string): Promise<number> => (await hub.call("POST", "/v1/auth/pair", { code, deviceName: "Test iPhone" }, null)).status;

describe("fardeskd pair on a member", () => {
  it("shows the hub's payload, the code is redeemed on the hub, and the command reports the device", async () => {
    await startRig();
    const { io, done } = await startPair();
    const payload = payloadOf(linkOf(io));
    expect(payload).toMatchObject({ v: 4, name: "Studio", url: hub.url, hub: true });
    expect(await redeemOnHub(payload.code)).toBe(200);
    expect(await done).toBe(0);
    expect(io.out.join("\n")).toContain("paired: Test iPhone");
  });

  it("does not let the member itself redeem the hub's code", async () => {
    await startRig();
    const { io, done } = await startPair();
    const { code } = payloadOf(linkOf(io));
    expect((await member.call("POST", "/v1/auth/pair", { code, deviceName: "Test iPhone" }, null)).status).toBe(401);
    expect(await redeemOnHub(code)).toBe(200);
    expect(await done).toBe(0);
  });

  it("with --this-machine-only keeps today's behaviour: the member's own payload, redeemed on the member", async () => {
    await startRig();
    const { io, done } = await startPair(["--this-machine-only"]);
    const payload = payloadOf(linkOf(io));
    expect(payload).toMatchObject({ name: "Laptop", url: member.url, hub: false });
    expect((await member.call("POST", "/v1/auth/pair", { code: payload.code, deviceName: "Test iPhone" }, null)).status).toBe(200);
    expect(await done).toBe(0);
  });

  it("fails loud in plain words when the hub does not answer", async () => {
    await startRig({ memberHubUrl: `http://127.0.0.1:${await freePort()}` });
    const { io, done } = await startPair();
    expect(await done).toBe(1);
    const text = io.err.join("\n");
    expect(text).toContain("does not answer");
    expect(text).toContain("pairing here would give the phone only this machine");
    expect(text).toContain("fardeskd pair --this-machine-only");
    expect(linkOf(io)).toBe("");
  });

  it("closes the hub's window when the command is stopped", async () => {
    await startRig();
    const { io, done } = await startPair();
    const { code } = payloadOf(linkOf(io));
    io.stop();
    expect(await done).toBe(1);
    expect(await redeemOnHub(code)).toBe(401);
  });
});

describe("Pair another device in the app on a member", () => {
  it("returns the hub's link, answers the window status from the hub and closes the hub's window", async () => {
    await startRig();
    const opened = pairCodeResultSchema.parse((await member.call("POST", "/v1/auth/pair-code", undefined, MEMBER_TOKEN)).json);
    expect(payloadOf(opened.link ?? "")).toMatchObject({ name: "Studio", url: hub.url, hub: true, code: opened.code });
    const windowId = windowIdOf(opened.code);
    const state = async (): Promise<unknown> => (await member.call("GET", `/v1/auth/pair-window?window=${windowId}`, undefined, MEMBER_TOKEN)).json;
    expect(await state()).toMatchObject({ state: "open" });
    expect((await member.call("POST", `/v1/auth/pair-window/close?window=${windowId}`, undefined, MEMBER_TOKEN)).status).toBe(200);
    expect(await redeemOnHub(opened.code)).toBe(401);
  });

  it("gives a paired device the member's own window and payload, never the hub's (no second token for its own node, the revoke chain holds)", async () => {
    await startRig();
    const own = pairCodeResultSchema.parse((await member.call("POST", "/v1/auth/pair-code?scope=this-machine", undefined, MEMBER_TOKEN)).json);
    const login = loginResultSchema.parse((await member.call("POST", "/v1/auth/pair", { code: own.code, deviceName: "Test iPhone" }, null)).json);
    const opened = pairCodeResultSchema.parse((await member.call("POST", "/v1/auth/pair-code", undefined, login.token)).json);
    expect(payloadOf(opened.link ?? "")).toMatchObject({ name: "Laptop", url: member.url, hub: false });
    expect(await redeemOnHub(opened.code)).toBe(401);
  });

  it("names the member in the hub's device list for a device paired through its window", async () => {
    await startRig();
    const opened = pairCodeResultSchema.parse((await member.call("POST", "/v1/auth/pair-code", undefined, MEMBER_TOKEN)).json);
    expect(await redeemOnHub(opened.code)).toBe(200);
    const { devices } = authDeviceListSchema.parse((await hub.call("GET", "/v1/auth/devices")).json);
    expect(devices.find((device) => device.name === "Test iPhone")?.pairedBy).toBe("member:Laptop");
  });

  it("asks the hub with the member's current master token after a rotation, without a restart of the member", async () => {
    await startRig();
    expect((await member.call("POST", "/v1/auth/rotate-token", undefined, MEMBER_TOKEN)).status).toBe(200);
    const rotated = String(readConfigFile(join(member.config.stateDir, "config.json"))["token"]);
    expect(rotated).not.toBe(MEMBER_TOKEN);
    await hub.close();
    await startHubOn({ hubPeerToken: rotated });
    const answer = await member.call("POST", "/v1/auth/pair-code", undefined, rotated);
    expect(answer.status).toBe(200);
    expect(payloadOf(pairCodeResultSchema.parse(answer.json).link ?? "")).toMatchObject({ name: "Studio", hub: true });
  });

  it("forgets a window on the hub and on the member once it is closed", async () => {
    await startRig();
    const opened = pairCodeResultSchema.parse((await member.call("POST", "/v1/auth/pair-code", undefined, MEMBER_TOKEN)).json);
    const windowId = windowIdOf(opened.code);
    expect((await member.call("POST", `/v1/auth/pair-window/close?window=${windowId}`, undefined, MEMBER_TOKEN)).status).toBe(200);
    expect((await hub.call("GET", `/v1/hub/member-pair-window?window=${windowId}`, undefined, MEMBER_TOKEN)).status).toBe(404);
    expect((await member.call("GET", `/v1/auth/pair-window?window=${windowId}`, undefined, MEMBER_TOKEN)).json).toMatchObject({ state: "none" });
  });

  it("with scope=this-machine opens the member's own window", async () => {
    await startRig();
    const opened = pairCodeResultSchema.parse((await member.call("POST", "/v1/auth/pair-code?scope=this-machine", undefined, MEMBER_TOKEN)).json);
    expect(payloadOf(opened.link ?? "")).toMatchObject({ name: "Laptop", url: member.url, hub: false });
  });
});

describe("the hub's member-pair route", () => {
  const ask = async (token: string | null): Promise<number> => (await hub.call("POST", MEMBER_PATH, undefined, token)).status;

  it("opens a window for a configured peer's address with the token the hub holds for it", async () => {
    await startRig();
    const answer = await hub.call("POST", MEMBER_PATH, undefined, MEMBER_TOKEN);
    expect(answer.status).toBe(200);
    const opened = pairCodeResultSchema.parse(answer.json);
    expect(await redeemOnHub(opened.code)).toBe(200);
  });

  it("refuses a request from an address that is no configured peer", async () => {
    await startRig({ hubPeerUrl: "http://127.0.0.2:1" });
    const answer = await hub.call("POST", MEMBER_PATH, undefined, MEMBER_TOKEN);
    expect(answer.status).toBe(403);
    expect(await member.call("POST", "/v1/auth/pair-code", undefined, MEMBER_TOKEN).then((result) => result.status)).toBe(403);
  });

  it("refuses the right address with the wrong token, no token, or the hub's own token", async () => {
    await startRig();
    expect(await ask("w".repeat(48))).toBe(403);
    expect(await ask(null)).toBe(403);
    expect(await ask(TEST_TOKEN)).toBe(403);
  });

  it("refuses the right address when the hub holds no token for that peer", async () => {
    await startRig({ hubPeerToken: "x".repeat(48) });
    expect(await ask(MEMBER_TOKEN)).toBe(403);
  });

  it("forgets a member's window the hub no longer knows, and keeps the one a newer window replaced", async () => {
    await startRig();
    const open = async (): Promise<string> => windowIdOf(pairCodeResultSchema.parse((await hub.call("POST", MEMBER_PATH, undefined, MEMBER_TOKEN)).json).code);
    const [first, second] = [await open(), await open()];
    await open();
    const state = async (windowId: string): Promise<{ status: number; json: unknown }> => hub.call("GET", `/v1/hub/member-pair-window?window=${windowId}`, undefined, MEMBER_TOKEN);
    expect((await state(first)).status).toBe(404);
    expect((await state(second)).json).toMatchObject({ state: "cancelled" });
  });

  it("does not let a member read or close a window the route never opened", async () => {
    await startRig();
    const own = pairCodeResultSchema.parse((await hub.call("POST", "/v1/auth/pair-code")).json);
    const windowId = windowIdOf(own.code);
    expect((await hub.call("GET", `/v1/hub/member-pair-window?window=${windowId}`, undefined, MEMBER_TOKEN)).status).toBe(404);
    expect((await hub.call("POST", `/v1/hub/member-pair-window/close?window=${windowId}`, undefined, MEMBER_TOKEN)).status).toBe(404);
  });
});
