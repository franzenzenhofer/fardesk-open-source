// The hub against real daemons on 127.0.0.1: one live peer, one closed port, the hub itself.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { WebSocket } from "ws";
import { pairAs } from "../../test/support/auth.js";
import { addIdleSession, hubConfig } from "../../test/support/hubRig.js";
import { TEST_TOKEN, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { fakeMember } from "../../test/support/fakeMember.js";
import { DEVICES_PATH } from "./devices.js";
import { NOT_LINKED, SERVICE_NOT_RUNNING } from "./failure.js";
import { activityPageSchema, authDeviceListSchema, errorResponseSchema, hubStateSchema, machineSchema, sessionSummarySchema, streamEventSchema } from "../contract/schema.js";
import type { StreamEvent } from "../contract/schema.js";

const RELAY_MAX_MS = 1_000;

let peer: TestDaemon;
let hub: TestDaemon;

async function startHub(extra: Record<string, unknown> = {}): Promise<TestDaemon> {
  return startTestDaemon({ ...(await hubConfig(peer.url)), ...extra });
}

const state = async (): Promise<ReturnType<typeof hubStateSchema.parse>> => hubStateSchema.parse((await hub.call("GET", "/v1/hub")).json);
const entry = async (name: string): Promise<ReturnType<typeof hubStateSchema.parse>["machines"][number] | undefined> =>
  (await state()).machines.find((machine) => machine.name === name);

async function untilPeerLive(): Promise<void> {
  await waitUntil(async () => (await entry("Peer A"))?.online === true);
  await waitUntil(async () => (await hub.call("GET", "/m/Peer%20A/v1/machine")).status === 200);
}

async function addSession(): Promise<string> {
  return addIdleSession(peer);
}

beforeEach(async () => {
  peer = await startTestDaemon({ name: "Peer A" });
  hub = await startHub();
});

afterEach(async () => {
  await hub.close();
  await peer.close();
});

describe("GET /v1/hub", () => {
  it("lists the hub first, a live peer online, a closed port and a tokenless peer offline with plain problems", async () => {
    await untilPeerLive();
    const hubState = await state();
    expect(hubState.hub).toBe("hub-box");
    expect(hubState.machines.map((machine) => machine.name)).toEqual(["hub-box", "Peer A", "dead", "unlinked"]);
    expect(hubState.machines[0]).toMatchObject({ hub: true, online: true, problem: null });
    expect(hubState.machines[1]).toMatchObject({ online: true, problem: null });
    expect(hubState.machines[1]?.latencyMs).not.toBeNull();
    const dead = await waitForProblem("dead");
    expect(dead).toMatchObject({ online: false, latencyMs: null });
    expect(dead.problem).toBe(SERVICE_NOT_RUNNING);
    expect(dead.reason).toBe("daemon-not-running");
    expect((await entry("Peer A"))?.reason).toBeUndefined();
    expect(dead.detail).toContain("ECONNREFUSED");
    expect(await entry("unlinked")).toMatchObject({ problem: NOT_LINKED.problem, detail: NOT_LINKED.detail, reason: "refused" });
  });

  it("counts sessions of a peer from its stream", async () => {
    await untilPeerLive();
    await addSession();
    await waitUntil(async () => (await entry("Peer A"))?.sessions === 1);
    expect((await entry("Peer A"))?.sessions).toBe(1);
  });

  it("shows a prompt with the same words as an earlier one as its own new row, in the member's answer and through the hub", async () => {
    await untilPeerLive();
    const { sessionId, path } = peer.home.addTranscript({ fixture: "01b-minimal-session" });
    peer.home.addRegistry({ fixture: "busy", sessionId });
    await waitUntil(() => peer.services.sessions().some((session) => session.id === sessionId));
    const rows = async (target: TestDaemon, base: string): Promise<{ id: string; kind: string; text?: string }[]> =>
      (activityPageSchema.parse((await target.call("GET", `${base}/v1/sessions/${sessionId}/activity`)).json).items);
    const before = await rows(hub, "/m/Peer%20A");
    const first = before.find((row) => row.kind === "user");
    expect(first?.text).toBeDefined();
    // The app sends the same words first (the member refuses the seeded session), then the row appears in the transcript.
    await hub.call("POST", `/m/Peer%20A/v1/sessions/${sessionId}/message`, { text: first?.text });
    peer.home.appendLine(path, JSON.stringify({ parentUuid: null, isSidechain: false, type: "user", message: { role: "user", content: first?.text }, uuid: "the-same-words-again", timestamp: new Date().toISOString(), sessionId, cwd: "/Users/dev/dev", version: "2.1.318", userType: "external", entrypoint: "cli" }));
    await waitUntil(async () => (await rows(peer, "")).some((row) => row.id === "the-same-words-again"));
    await waitUntil(async () => (await rows(hub, "/m/Peer%20A")).some((row) => row.id === "the-same-words-again"));
  });

  it("shows nothing working or waiting for a peer that went offline, however busy it was", async () => {
    await untilPeerLive();
    const { sessionId } = peer.home.addTranscript({ fixture: "01-simple-session" });
    peer.home.addRegistry({ fixture: "busy", sessionId });
    await waitUntil(async () => (await entry("Peer A"))?.working === 1);
    await peer.close();
    peer = await startTestDaemon({ name: "Peer B" });
    await waitUntil(async () => (await entry("Peer A"))?.online === false);
    expect(await entry("Peer A")).toMatchObject({ sessions: 1, working: 0, waiting: 0 });
  });
});

async function waitForProblem(name: string): Promise<NonNullable<Awaited<ReturnType<typeof entry>>>> {
  await waitUntil(async () => {
    const problem = (await entry(name))?.problem;
    return problem !== null && problem !== undefined && problem !== "not checked yet";
  });
  const found = await entry(name);
  if (found === undefined) throw new Error(`no machine ${name}`);
  return found;
}

describe("/m/<machine>", () => {
  it("serves the hub's own machine through /m/<self>/ and the peer's machine from cache", async () => {
    await untilPeerLive();
    const own = await hub.call("GET", "/m/hub-box/v1/machine");
    expect(machineSchema.parse(own.json).name).toBe("hub-box");
    const viaHub = await hub.call("GET", "/m/Peer%20A/v1/machine");
    expect(viaHub.status).toBe(200);
    expect(machineSchema.parse(viaHub.json).name).toBe("Peer A");
  });

  it("answers sessions and the newest activity page of a peer from its cache", async () => {
    await untilPeerLive();
    const id = await addSession();
    await waitUntil(async () => (await entry("Peer A"))?.sessions === 1);
    const sessions = sessionSummarySchema.array().parse((await hub.call("GET", "/m/Peer%20A/v1/sessions")).json);
    expect(sessions.map((session) => session.id)).toEqual([id]);
    const direct = activityPageSchema.parse((await peer.call("GET", `/v1/sessions/${id}/activity`)).json);
    const first = activityPageSchema.parse((await hub.call("GET", `/m/Peer%20A/v1/sessions/${id}/activity`)).json);
    const second = activityPageSchema.parse((await hub.call("GET", `/m/Peer%20A/v1/sessions/${id}/activity?limit=2`)).json);
    expect(first).toEqual(direct);
    expect(second.items).toEqual(direct.items.slice(-2));
    const older = await hub.call("GET", `/m/Peer%20A/v1/sessions/${id}/activity?limit=2&before=${second.nextBefore}`);
    expect(activityPageSchema.parse(older.json).items).toEqual(direct.items.slice(-4, -2));
  });

  it("forwards the full list (scope=all, Older chats) to the peer instead of answering it with the cached main list", async () => {
    await untilPeerLive();
    const { sessionId: id } = peer.home.addTranscript({ fixture: "01b-minimal-session" });
    await waitUntil(() => peer.services.sessions().some((session) => session.id === id));
    await waitUntil(async () => (await entry("Peer A"))?.sessions === 1);
    expect((await peer.call("POST", `/v1/sessions/${id}/hide`)).status).toBe(200);
    await waitUntil(async () => (await entry("Peer A"))?.sessions === 0);
    const all = sessionSummarySchema.array().parse((await hub.call("GET", "/m/Peer%20A/v1/sessions?scope=all")).json);
    const direct = sessionSummarySchema.array().parse((await peer.call("GET", "/v1/sessions?scope=all")).json);
    expect(all.map((session) => session.id)).toEqual(direct.map((session) => session.id));
    expect(all.map((session) => session.id)).toContain(id);
  });

  it("serves a longer page than the one that filled its cache, with the same rows the peer has", async () => {
    await untilPeerLive();
    const id = await addSession();
    await waitUntil(async () => (await entry("Peer A"))?.sessions === 1);
    const direct = activityPageSchema.parse((await peer.call("GET", `/v1/sessions/${id}/activity`)).json);
    const short = activityPageSchema.parse((await hub.call("GET", `/m/Peer%20A/v1/sessions/${id}/activity?limit=2`)).json);
    expect(short.items).toEqual(direct.items.slice(-2));
    expect(short.nextBefore).not.toBeNull();
    const longer = activityPageSchema.parse((await hub.call("GET", `/m/Peer%20A/v1/sessions/${id}/activity?limit=4`)).json);
    expect(longer.items).toEqual(direct.items.slice(-4));
  });

  it("forwards a POST to the peer with the peer token and passes its status through", async () => {
    await untilPeerLive();
    const id = await addSession();
    const muted = await hub.call("POST", `/m/Peer%20A/v1/sessions/${id}/mute`, { muted: true });
    expect(muted).toEqual({ status: 200, json: { ok: true } });
    expect(peer.services.sessions().find((session) => session.id === id)?.muted).toBe(true);
    const missing = await hub.call("POST", "/m/Peer%20A/v1/sessions/nope/mute", { muted: true });
    expect(missing.status).toBe(404);
    expect(errorResponseSchema.parse(missing.json).error.code).toBe("not_found");
  });

  it("passes the binary bytes and media type of a peer's attachment through", async () => {
    await untilPeerLive();
    const id = await addSession();
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x80]);
    const headers = { authorization: `Bearer ${TEST_TOKEN}` };
    const stored = await peer.fetch(`/v1/sessions/${id}/attachments`, { method: "POST", headers: { ...headers, "content-type": "image/png" }, body: bytes });
    const { path } = (await stored.json()) as { path: string };
    const viaHub = await hub.fetch(`/m/Peer%20A/v1/sessions/${id}/attachment?path=${encodeURIComponent(path)}`, { headers });
    expect(viaHub.status).toBe(200);
    expect(viaHub.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await viaHub.arrayBuffer())).toEqual(bytes);
  });

  it("passes a chat image of 1.5 MB up to a peer and back unchanged, and its clear", async () => {
    await untilPeerLive();
    const id = await addSession();
    const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(1_500_000, 7)]);
    const headers = { authorization: `Bearer ${TEST_TOKEN}` };
    const stored = await hub.fetch(`/m/Peer%20A/v1/sessions/${id}/image`, { method: "POST", headers: { ...headers, "content-type": "image/jpeg" }, body: bytes });
    expect(stored.status).toBe(200);
    const { image } = (await stored.json()) as { image: string };
    expect(peer.services.sessions().find((session) => session.id === id)?.label.image).toBe(image);
    const viaHub = await hub.fetch(`/m/Peer%20A/v1/sessions/${id}/image?v=${image}`, { headers });
    expect(viaHub.headers.get("content-type")).toBe("image/jpeg");
    expect(Buffer.from(await viaHub.arrayBuffer())).toEqual(bytes);
    expect((await hub.call("POST", `/m/Peer%20A/v1/sessions/${id}/image/clear`)).json).toEqual({ ok: true });
    expect(peer.services.sessions().find((session) => session.id === id)?.label.image).toBeNull();
  });

  it("answers 503 machine_offline at once for an offline peer and 404 for an unknown machine", async () => {
    await waitForProblem("dead");
    const started = Date.now();
    const offline = await hub.call("GET", "/m/dead/v1/sessions");
    expect(Date.now() - started).toBeLessThan(1000);
    expect(offline.status).toBe(503);
    const error = errorResponseSchema.parse(offline.json).error;
    expect(error.code).toBe("machine_offline");
    expect(error.message).toBe(`The hub could not reach dead. ${SERVICE_NOT_RUNNING} Detail: connection refused (ECONNREFUSED). It has not answered since the hub started.`);
    const unlinked = await hub.call("POST", "/m/unlinked/v1/sessions/x/stop");
    expect(unlinked.status).toBe(503);
    const unknown = await hub.call("GET", "/m/Nowhere/v1/sessions");
    expect(unknown.status).toBe(404);
    expect(errorResponseSchema.parse(unknown.json).error.message).toContain("hub-box, Peer A, dead, unlinked");
    expect((await hub.call("GET", "/m/%E0%A4%A/v1/sessions")).status).toBe(400);
  });

  it("registers a device on the hub and forwards it to the peer", async () => {
    await untilPeerLive();
    const token = "a".repeat(64);
    const done = await hub.call("POST", "/m/Peer%20A/v1/devices", { apnsToken: token, environment: "sandbox", name: "phone", notifications: ["done"] });
    expect(done.status).toBe(200);
    const bad = await hub.call("POST", "/m/Peer%20A/v1/devices", { nope: true });
    expect(bad.status).toBe(400);
  });
});

describe("devices of a phone in hub mode", () => {
  const peerFile = (file: string): string => (existsSync(join(peer.config.stateDir, file)) ? readFileSync(join(peer.config.stateDir, file), "utf8") : "");

  it("passes the APNs token registered at the hub on to the linked peers, and still answers when a peer is offline", async () => {
    await untilPeerLive();
    await waitForProblem("dead");
    const apnsToken = "b".repeat(64);
    const done = await hub.call("POST", "/v1/devices", { apnsToken, environment: "sandbox", name: "phone", notifications: ["done"] });
    expect(done.status).toBe(200);
    await waitUntil(() => peerFile("devices.json").includes(apnsToken));
    expect(readFileSync(join(hub.config.stateDir, "devices.json"), "utf8")).toContain(apnsToken);
  });

  it("hands a registration addressed to one member to that member once, not once by the fan-out and once more (DHP-15)", async () => {
    const member = await fakeMember({ status: 200 });
    await hub.close();
    hub = await startTestDaemon({ name: "hub-box", hub: { enabled: true, probeMs: 200 }, peers: [{ name: "Peer A", url: member.url }], coordinator: { peerTokens: { "Peer A": TEST_TOKEN } } });
    await waitUntil(async () => (await entry("Peer A"))?.online === true);
    const done = await hub.call("POST", "/m/Peer%20A/v1/devices", { apnsToken: "d".repeat(64), environment: "sandbox", name: "phone", notifications: ["done"] });
    expect(done.status).toBe(200);
    expect(member.received.filter((post) => post.path === DEVICES_PATH)).toHaveLength(1);
  });

  it("answers /m/<peer>/v1/auth/devices from the peer, not from the hub's own devices", async () => {
    await hub.close();
    await peer.close();
    peer = await startTestDaemon({ name: "Peer A" });
    hub = await startHub();
    await pairAs(peer, "Peer Phone");
    const { token } = await pairAs(hub, "Hub Phone");
    await untilPeerLive();
    const names = async (path: string): Promise<string[]> => authDeviceListSchema.parse((await hub.call("GET", path)).json).devices.map((device) => device.name);
    expect(await names("/m/Peer%20A/v1/auth/devices")).toEqual(["Peer Phone"]);
    expect(await names("/m/hub-box/v1/auth/devices")).toEqual(["Hub Phone"]);
    expect(await names("/v1/auth/devices")).toEqual(["Hub Phone"]);
    const pairCode = "/m/Peer%20A/v1/auth/pair-code";
    expect((await hub.call("POST", pairCode, undefined, token)).status).toBe(401);
    expect((await hub.call("POST", pairCode)).status).toBe(200);
  });
});

describe("auth", () => {
  it("rejects a wrong or missing token with 401 on /v1/hub and /m/", async () => {
    for (const token of [null, "x".repeat(48)]) {
      expect((await hub.call("GET", "/v1/hub", undefined, token)).status).toBe(401);
      expect((await hub.call("GET", "/m/Peer%20A/v1/sessions", undefined, token)).status).toBe(401);
    }
  });

  it("has no login route on any machine: only the bearer or a pairing code gets in", async () => {
    for (const machine of ["Peer%20A", "hub-box", "Nowhere"]) {
      const login = await hub.call("POST", `/m/${machine}/v1/auth/login`, { password: "whatever1", deviceName: "cli" }, null);
      expect(login.status).toBe(401);
    }
    expect((await hub.call("POST", "/v1/auth/login", { password: "whatever1", deviceName: "cli" })).status).toBe(404);
    expect((await hub.call("GET", "/m/Peer%20A/v1/auth/devices")).status).toBe(200);
  });

  it("does not forward the pairing redeem: no bearer is 401 without naming any machine, and a bearer is refused too (F06)", async () => {
    await waitForProblem("dead");
    const pair = { code: "x".repeat(43), deviceName: "probe" };
    for (const machine of ["Nowhere", "dead", "Peer%20A"]) {
      const anonymous = await hub.call("POST", `/m/${machine}/v1/auth/pair`, pair, null);
      expect(anonymous.status).toBe(401);
      const { message } = errorResponseSchema.parse(anonymous.json).error;
      for (const name of ["hub-box", "Peer A", "dead", "unlinked"]) expect(message).not.toContain(name);
      expect((await hub.call("POST", `/m/${machine}/v1/auth/pair`, pair)).status).toBe(400);
    }
    // An authenticated caller on a bearer route still gets the full explanation.
    expect(errorResponseSchema.parse((await hub.call("GET", "/m/Nowhere/v1/sessions")).json).error.message).toContain("hub-box, Peer A, dead, unlinked");
  });
});

function openRelay(path: string, token = TEST_TOKEN): { events: StreamEvent[]; ws: WebSocket; opened: Promise<void> } {
  const ws = hub.connectStream(path, { authorization: `Bearer ${token}` });
  const events: StreamEvent[] = [];
  ws.on("message", (data: Buffer) => { events.push(streamEventSchema.parse(JSON.parse(data.toString()))); });
  const opened = new Promise<void>((resolve, reject) => {
    ws.once("open", () => { resolve(); });
    ws.once("error", reject);
  });
  return { events, ws, opened };
}

function upgradeStatus(path: string, token = TEST_TOKEN): Promise<number> {
  const ws = hub.connectStream(path, { authorization: `Bearer ${token}` });
  return new Promise((resolve, reject) => {
    ws.once("unexpected-response", (_request, response) => { resolve(response.statusCode ?? 0); });
    ws.once("open", () => { ws.close(); reject(new Error("upgrade accepted")); });
    ws.once("error", () => undefined);
  });
}

describe("stream relay", () => {
  it("sends hello from the cache and relays the peer's session events", async () => {
    await untilPeerLive();
    const relay = openRelay("/m/Peer%20A/v1/stream");
    await relay.opened;
    await waitUntil(() => relay.events.length > 0);
    const hello = relay.events[0];
    expect(hello?.type).toBe("hello");
    if (hello?.type === "hello") expect(hello.machine.name).toBe("Peer A");
    const id = await addSession();
    await waitUntil(() => relay.events.some((event) => event.type === "session" && event.session.id === id));
    relay.ws.close();
  });

  it("relays the peer's hello to the phone when a chat is removed from its list", async () => {
    const { sessionId } = peer.home.addTranscript({ fixture: "01b-minimal-session" });
    await waitUntil(() => peer.services.sessions().some((session) => session.id === sessionId));
    await untilPeerLive();
    await waitUntil(() => peer.services.sessions().length > 0);
    const relay = openRelay("/m/Peer%20A/v1/stream");
    await relay.opened;
    const listsOf = (): string[][] => relay.events.flatMap((event) => (event.type === "hello" ? [event.sessions.map((session) => session.id)] : []));
    await waitUntil(() => listsOf().some((list) => list.includes(sessionId)));
    const seen = listsOf().length;
    expect((await peer.call("POST", `/v1/sessions/${sessionId}/hide`)).status).toBe(200);
    await waitUntil(() => listsOf().length > seen && !(listsOf().at(-1) ?? []).includes(sessionId), RELAY_MAX_MS);
    relay.ws.close();
  });

  it("serves its own stream under /m/<self>/ and refuses offline, unknown and unauthorised upgrades", async () => {
    const own = openRelay("/m/hub-box/v1/stream");
    await own.opened;
    await waitUntil(() => own.events[0]?.type === "hello");
    own.ws.close();
    await waitForProblem("dead");
    expect(await upgradeStatus("/m/dead/v1/stream")).toBe(503);
    expect(await upgradeStatus("/m/Nowhere/v1/stream")).toBe(404);
    expect(await upgradeStatus("/m/Peer%20A/v1/stream", "x".repeat(48))).toBe(401);
    expect(await upgradeStatus("/m/Peer%20A/v1/elsewhere")).toBe(404);
  });
});

describe("hub disabled", () => {
  it("has no /v1/hub and no /m/ routes", async () => {
    const plain = await startTestDaemon();
    expect((await plain.call("GET", "/v1/hub")).status).toBe(404);
    expect((await plain.call("GET", "/m/test-mac/v1/machine")).status).toBe(404);
    await plain.close();
  });
});
