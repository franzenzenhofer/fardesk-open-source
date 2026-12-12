// Relay deliveries on a real local relay stand-in: which refusals end a registration (M22) and which 429s are retried (M23).
import { describe, expect, it } from "vitest";
import { ALL, NOW, RELAY_ID_A, registerRelay, setup } from "../../test/support/notifierRig.js";
import type { RelayRig } from "../../test/support/notifierRig.js";
import { relayAnswer } from "../../test/support/relayServer.js";
import { createLogger } from "../core/log.js";
import type { ApnsNotification } from "./apns.js";
import { FORBIDDEN_STREAK_LIMIT, FORBIDDEN_STREAK_MIN_MS, createForbiddenStreaks, relayDeliveries } from "./relayDelivery.js";

const notification = (category: ApnsNotification["category"]): ApnsNotification => ({ title: "t", body: "b", category, threadId: "s1", data: {}, collapseId: `s1:${category}` });

async function rig(): Promise<{ relay: RelayRig; lines: string[] }> {
  const { relay } = await setup({ relay: true, withApns: false });
  if (relay === null) throw new Error("relay rig missing");
  registerRelay(relay, RELAY_ID_A, ALL);
  return { relay, lines: [] };
}

const deliver = async (relay: RelayRig, lines: string[], category: ApnsNotification["category"]): Promise<boolean[]> => {
  const log = createLogger((line) => { lines.push(line); }, () => new Date(NOW));
  return Promise.all(relayDeliveries(relay.channel, log, null, notification(category)).map(async (run) => run()));
};

describe("forbidden streaks", () => {
  it("ends a registration only after enough 403s in a row that began more than an hour ago", () => {
    const streaks = createForbiddenStreaks();
    for (let count = 1; count < FORBIDDEN_STREAK_LIMIT; count += 1) expect(streaks.record("a", count)).toBe(false);
    expect(streaks.record("a", FORBIDDEN_STREAK_MIN_MS)).toBe(false);
    expect(streaks.record("a", FORBIDDEN_STREAK_MIN_MS + 2)).toBe(true);
    streaks.clear("a");
    expect(streaks.record("a", FORBIDDEN_STREAK_MIN_MS + 3)).toBe(false);
  });

  it("forgets the streak of a registration that is no longer registered, and keeps the others", () => {
    const streaks = createForbiddenStreaks();
    for (let count = 1; count < FORBIDDEN_STREAK_LIMIT; count += 1) {
      streaks.record("gone", count);
      streaks.record("kept", count);
    }
    streaks.retain(["kept"]);
    expect(streaks.record("gone", FORBIDDEN_STREAK_MIN_MS + 2)).toBe(false);
    expect(streaks.record("kept", FORBIDDEN_STREAK_MIN_MS + 2)).toBe(true);
  });
});

describe("relay refusals", () => {
  it("keeps a registration the relay answers 403 for, and logs it", async () => {
    const { relay, lines } = await rig();
    relay.server.script.push(relayAnswer(403, "forbidden"));
    expect(await deliver(relay, lines, "DONE")).toEqual([false]);
    expect(relay.devices.list().map((entry) => entry.relayId)).toEqual([RELAY_ID_A]);
    expect(lines.join("\n")).toContain("push_failed");
  });

  it("drops a registration the relay answers 410 for", async () => {
    const { relay, lines } = await rig();
    relay.server.script.push(relayAnswer(410, "gone", "unregistered"));
    expect(await deliver(relay, lines, "DONE")).toEqual([false]);
    expect(relay.devices.list()).toEqual([]);
    expect(lines.join("\n")).toContain("push_device_removed");
  });

  it("keeps a registration whose storage the relay could not read (503 with retry-after) and does not count it as a refusal (R11)", async () => {
    const { relay, lines } = await rig();
    const unavailable = { ...relayAnswer(503, "unavailable"), headers: { "retry-after": "60" } };
    for (let count = 0; count < FORBIDDEN_STREAK_LIMIT + 1; count += 1) relay.server.script.push(unavailable);
    for (let count = 0; count < FORBIDDEN_STREAK_LIMIT + 1; count += 1) expect(await deliver(relay, lines, "PERMISSION")).toEqual([false]);
    expect(relay.server.requests).toHaveLength(FORBIDDEN_STREAK_LIMIT + 1);
    expect(relay.devices.list().map((entry) => entry.relayId)).toEqual([RELAY_ID_A]);
    expect(lines.join("\n")).toContain("push_failed");
    expect(lines.join("\n")).not.toContain("push_device_removed");
  });

  it("retries a request push once after a short retry-after, and does not retry a done push or a long wait", async () => {
    const { relay, lines } = await rig();
    const limited = { ...relayAnswer(429, "rate_limited"), headers: { "retry-after": "0" } };
    relay.server.script.push(limited);
    expect(await deliver(relay, lines, "PERMISSION")).toEqual([true]);
    expect(relay.server.requests).toHaveLength(2);
    relay.server.script.push(limited);
    expect(await deliver(relay, lines, "DONE")).toEqual([false]);
    expect(relay.server.requests).toHaveLength(3);
    relay.server.script.push({ ...limited, headers: { "retry-after": "3600" } });
    expect(await deliver(relay, lines, "PERMISSION")).toEqual([false]);
    expect(relay.server.requests).toHaveLength(4);
  });
});
