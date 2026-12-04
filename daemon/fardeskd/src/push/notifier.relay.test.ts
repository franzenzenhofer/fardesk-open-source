// The notifier in relay mode: every push is sealed for the phone's key and posted to the relay; nothing readable goes out.
import { describe, expect, it } from "vitest";
import { sleep, waitUntil } from "../../test/support/env.js";
import { ALL, NOW, RELAY_ID_A, RELAY_ID_B, RELAY_KEY, TOKEN_A, registerRelay, register, session, setup } from "../../test/support/notifierRig.js";
import type { RelayRig } from "../../test/support/notifierRig.js";
import { relayAnswer } from "../../test/support/relayServer.js";
import { decryptRelay } from "../../test/support/relayVector.js";
import type { Activity } from "../contract/schema.js";

const permission: Extract<Activity, { kind: "permission" }> = {
  id: "req-r1", ts: NOW, kind: "permission", requestId: "r1", tool: "Bash", title: "Run npm test", summary: "in /work", cwd: "/work", destructive: false, state: "pending",
};
const settled = { ...permission, state: "allowed" } as const;

const opened = (rig: RelayRig, index = 0): ReturnType<typeof decryptRelay> => {
  const body: Record<string, unknown> = rig.server.requests[index]?.body ?? {};
  return decryptRelay(RELAY_KEY, String(body["relayId"]), { nonce: String(body["nonce"]), ciphertext: String(body["ciphertext"]) });
};

/** A relay phone for every kind of push, and the first request push already delivered to it. */
async function afterFirstPush(options: Parameters<typeof setup>[0] = {}): Promise<Awaited<ReturnType<typeof setup>> & { relay: RelayRig }> {
  const rig = await setup({ relay: true, withApns: false, ...options });
  const { relay } = rig;
  if (relay === null) throw new Error("relay rig missing");
  registerRelay(relay, RELAY_ID_A, ALL);
  rig.bus.publish({ type: "activity", sessionId: "s1", activity: permission });
  await waitUntil(() => relay.server.requests.length === 1);
  return { ...rig, relay };
}

describe("pushing through the relay", () => {
  it("seals the push for the phone and posts only the relay id, the secret, the kind and the encrypted part", async () => {
    const { relay } = await afterFirstPush({ content: "generic" });
    const request = relay.server.requests[0];
    expect(request).toMatchObject({ method: "POST", path: "/v1/send", body: { relayId: RELAY_ID_A, sendSecret: "s".repeat(43), kind: "PERMISSION", collapseId: "s1:PERMISSION" } });
    expect(Object.keys(request?.body ?? {}).sort()).toEqual(["ciphertext", "collapseId", "kind", "nonce", "relayId", "sendSecret"]);
    expect(JSON.stringify(request)).not.toContain("Run npm test");
    expect(JSON.stringify(request)).not.toContain("Bash");
    expect(opened(relay)).toEqual({
      title: "Title of s1",
      body: "Bash: in /work",
      threadId: "s1",
      category: "PERMISSION",
      data: { sessionId: "s1", machine: "mac-mini", requestId: "r1" },
      sentAt: expect.any(Number) as number,
    });
    // SEC-12: the seal carries the send time, so the phone can drop a replayed old push.
    expect(Math.abs((opened(relay).sentAt) - Date.now() / 1000)).toBeLessThan(60);
  });

  it("sends only to the phones that want the type, and nothing to a machine without a relay phone", async () => {
    const { bus, relay } = await setup({ relay: true, withApns: false });
    if (relay === null) throw new Error("relay rig missing");
    registerRelay(relay, RELAY_ID_A, ["permission"], "device-1");
    registerRelay(relay, RELAY_ID_B, ["done"], "device-2");
    bus.publish({ type: "activity", sessionId: "s1", activity: permission });
    await waitUntil(() => relay.server.requests.length === 1);
    await sleep(100);
    expect(relay.server.requests.map((request) => request.body["relayId"])).toEqual([RELAY_ID_A]);
  });

  it("replaces the request push with a quiet withdrawal under the same collapse id", async () => {
    const { bus, relay } = await afterFirstPush();
    bus.publish({ type: "activity", sessionId: "s1", activity: settled });
    await waitUntil(() => relay.server.requests.length === 2);
    expect(relay.server.requests[1]?.body).toMatchObject({ kind: "RESOLVED", collapseId: "s1:PERMISSION" });
    expect(opened(relay, 1)).toMatchObject({ category: "RESOLVED", data: { kind: "resolved", requestId: "r1" } });
  });

  it("drops a registration the relay calls gone, and keeps one that failed for another reason", async () => {
    const { bus, relay, logs } = await setup({ relay: true, withApns: false });
    if (relay === null) throw new Error("relay rig missing");
    registerRelay(relay, RELAY_ID_A, ALL, "device-1");
    registerRelay(relay, RELAY_ID_B, ALL, "device-2");
    relay.server.script.push(relayAnswer(410, "gone", "Unregistered"), relayAnswer(502, "apns_failed", "TooManyRequests"));
    bus.publish({ type: "session", session: session("working") });
    bus.publish({ type: "session", session: session("ended") });
    await waitUntil(() => logs.some((line) => line.includes("push_sent")));
    expect(relay.devices.list().map((entry) => entry.relayId)).toEqual([RELAY_ID_B]);
    expect(logs.join("\n")).toContain("push_device_removed");
    expect(logs.join("\n")).toContain("push_failed");
  });

  it("does not push for a muted or paused session and not while the relay mode has no registration", async () => {
    const { bus, relay, muted, state } = await setup({ relay: true, withApns: false });
    if (relay === null) throw new Error("relay rig missing");
    registerRelay(relay, RELAY_ID_A, ALL);
    muted.add("s1");
    bus.publish({ type: "activity", sessionId: "s1", activity: permission });
    muted.clear();
    state.paused = true;
    bus.publish({ type: "activity", sessionId: "s2", activity: permission });
    await sleep(150);
    expect(relay.server.requests).toHaveLength(0);
  });

  it("pushes through the relay and with its own key side by side when both are set up", async () => {
    const { bus, relay, sandbox, devices } = await setup({ relay: true });
    if (relay === null) throw new Error("relay rig missing");
    register(devices, TOKEN_A, ALL);
    registerRelay(relay, RELAY_ID_A, ALL);
    bus.publish({ type: "activity", sessionId: "s1", activity: permission });
    await waitUntil(() => sandbox.requests.length === 1 && relay.server.requests.length === 1);
  });
});

describe("the test push (ping)", () => {
  it("reaches every relay phone whatever it asked for, and counts the ones the relay accepted", async () => {
    const { notifier, relay } = await setup({ relay: true, withApns: false, content: "generic" });
    if (relay === null) throw new Error("relay rig missing");
    registerRelay(relay, RELAY_ID_A, [], "device-1");
    registerRelay(relay, RELAY_ID_B, ["done"], "device-2");
    relay.server.script.push({ status: 200, body: "{}" }, relayAnswer(502, "apns_failed", "InternalServerError"));
    expect(await notifier.ping("s1", "Build finished", "All green")).toBe(1);
    expect(opened(relay)).toMatchObject({ title: "Build finished", body: "All green", category: "DONE" });
  });

  it("says plainly when nothing is configured or no phone is registered", async () => {
    const none = await setup({ withApns: false });
    await expect(none.notifier.ping("s1", "t", "b")).rejects.toThrow(/push is not configured/);
    const empty = await setup({ relay: true, withApns: false });
    await expect(empty.notifier.ping("s1", "t", "b")).rejects.toThrow(/no device is registered/);
  });
});
