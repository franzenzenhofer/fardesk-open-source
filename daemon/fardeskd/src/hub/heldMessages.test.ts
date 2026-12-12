// The hub's kept messages (#261) without daemons: the file, its limits, the ends the app reads, and a replay that runs
// twice at once against a real HTTP member still hands each message over once.
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir, waitUntil } from "../../test/support/env.js";
import { fakeMember, watchMember } from "../../test/support/fakeMember.js";
import type { Answer, FakeMember } from "../../test/support/fakeMember.js";
import { createLogger } from "../core/log.js";
import { createHeldMessages } from "./heldMessages.js";
import type { HeldMessage, HeldMessages } from "./heldMessages.js";
import { createMessageQueue } from "./messageQueue.js";
import type { MessageQueueParts } from "./messageQueue.js";

const MEMBER = "Member";
const T0 = Date.parse("2026-12-03T10:00:00.000Z");
const READ_ONLY = 0o500;
const WRITABLE = 0o700;

function message(id: string, overrides: Partial<HeldMessage> = {}): HeldMessage {
  return { clientMessageId: id, sessionId: "s-1", device: "phone", path: "/v1/sessions/s-1/message", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: `words ${id}`, clientMessageId: id }), heldAt: new Date(T0).toISOString(), ...overrides };
}

describe("held messages", () => {
  it("keeps them in a file over a restart, one per client message id and chat", () => {
    const file = join(makeTempDir(), "hub-messages.json");
    const held = createHeldMessages(file, { now: () => T0 });
    expect(held.hold(MEMBER, message("a"))).toBe("held");
    expect(held.hold(MEMBER, message("a", { body: "again" }))).toBe("held");
    expect(held.hold(MEMBER, message("b"))).toBe("held");
    const reread = createHeldMessages(file, { now: () => T0 });
    expect(reread.list(MEMBER).map((entry) => [entry.clientMessageId, entry.body])).toEqual([["a", "again"], ["b", message("b").body]]);
    expect(reread.waits(MEMBER, "s-1")).toBe(true);
    expect(reread.waits(MEMBER, "s-2")).toBe(false);
  });

  it("refuses a message past the limit per member (count and body bytes) and drops none it already keeps", () => {
    const file = join(makeTempDir(), "hub-messages.json");
    const held = createHeldMessages(file, { now: () => T0, maxPerMember: 2, maxBytesPerMember: 10_000 });
    expect(held.hold(MEMBER, message("a"))).toBe("held");
    expect(held.hold(MEMBER, message("b"))).toBe("held");
    expect(held.hold(MEMBER, message("c"))).toBe("full");
    expect(held.hold("Other", message("c"))).toBe("held");
    expect(held.list(MEMBER).map((entry) => entry.clientMessageId)).toEqual(["a", "b"]);
    const big = createHeldMessages(join(makeTempDir(), "hub-messages.json"), { now: () => T0, maxPerMember: 10, maxBytesPerMember: 200 });
    expect(big.hold(MEMBER, message("small"))).toBe("held");
    expect(big.hold(MEMBER, message("large", { body: "x".repeat(300) }))).toBe("full");
  });

  it("tells each device only its own messages: held, then delivered or failed, kept a day after the end", () => {
    const file = join(makeTempDir(), "hub-messages.json");
    const clock = { now: T0 };
    const held = createHeldMessages(file, { now: () => clock.now });
    held.hold(MEMBER, message("a"));
    held.hold(MEMBER, message("b"));
    held.hold(MEMBER, message("c", { device: "laptop" }));
    held.settle(MEMBER, message("a"), { state: "delivered" });
    held.settle(MEMBER, message("b"), { state: "failed", reason: "no chat s-1" });
    const phone = held.outcomes("phone").map((entry) => [entry.clientMessageId, entry.state, entry.reason]);
    expect(phone).toEqual([["a", "delivered", undefined], ["b", "failed", "no chat s-1"]]);
    expect(createHeldMessages(file, { now: () => clock.now }).outcomes("laptop").map((entry) => entry.state)).toEqual(["held"]);
    expect(held.list(MEMBER).map((entry) => entry.clientMessageId)).toEqual(["c"]);
    clock.now += 25 * 60 * 60 * 1000;
    expect(held.outcomes("phone")).toEqual([]);
  });
});

/** The retry while the member answers, short for the tests. */
const RETRY_MS = 50;

/**
 * A slow member (a second replay that starts meanwhile must not send again) that answers `status` (its first POSTs
 * `answers`), its online monitor and an empty store in a folder of its own.
 */
async function against(status: number, answers: Answer[] = []): Promise<{ target: FakeMember; held: HeldMessages; parts: Omit<MessageQueueParts, "held">; folder: string }> {
  const target = await fakeMember({ status, delayMs: 100, refusal: "no chat s-1", answers });
  const monitor = watchMember(MEMBER, target.url);
  await waitUntil(() => monitor.status().online);
  const folder = makeTempDir();
  const held = createHeldMessages(join(folder, "hub-messages.json"), { now: () => T0 });
  return { target, held, folder, parts: { peer: () => monitor, log: createLogger(() => undefined, () => new Date()), retryMs: RETRY_MS } };
}

const sentIds = (target: FakeMember): string[] => target.received.map(({ body }) => (JSON.parse(body) as { clientMessageId: string }).clientMessageId);
const keptIds = (held: HeldMessages): string[] => held.list(MEMBER).map((entry) => entry.clientMessageId);

describe("replay", () => {
  it("hands a kept message over once, also when two replays run at the same time", async () => {
    const { target, held, parts } = await against(200);
    const queue = createMessageQueue({ held, ...parts });
    held.hold(MEMBER, message("a"));
    held.hold(MEMBER, message("b"));
    await Promise.all([queue.replay(MEMBER), queue.replay(MEMBER), queue.replay(MEMBER)]);
    await queue.replay(MEMBER);
    expect(sentIds(target)).toEqual(["a", "b"]);
    expect(held.outcomes("phone").map((entry) => entry.state)).toEqual(["delivered", "delivered"]);
    queue.close();
  });

  it("goes on after a refusal: the refused one fails with the member's words, the next one is still sent", async () => {
    const { target, held, parts } = await against(404);
    const refused: string[] = [];
    const queue = createMessageQueue({ held, ...parts, onFailed: (name, kept) => { refused.push(`${name}/${kept.clientMessageId}`); } });
    held.hold(MEMBER, message("a"));
    held.hold(MEMBER, message("b", { sessionId: "s-2" }));
    await queue.replay(MEMBER);
    expect(target.received).toHaveLength(2);
    expect(refused).toEqual([`${MEMBER}/a`, `${MEMBER}/b`]);
    expect(held.outcomes("phone").map((entry) => [entry.state, entry.reason])).toEqual([["failed", "no chat s-1"], ["failed", "no chat s-1"]]);
    queue.close();
  });

  it("holds back only the chat whose message the member answered with 503: another chat goes on, the order in a chat stays", async () => {
    const { target, held, parts } = await against(200, [{ status: 503 }]);
    const queue = createMessageQueue({ held, ...parts });
    held.hold(MEMBER, message("a"));
    held.hold(MEMBER, message("b"));
    held.hold(MEMBER, message("c", { sessionId: "s-2" }));
    await queue.replay(MEMBER);
    expect(sentIds(target)).toEqual(["a", "c"]);
    expect(keptIds(held)).toEqual(["a", "b"]);
    await waitUntil(() => held.list(MEMBER).length === 0);
    expect(sentIds(target)).toEqual(["a", "c", "a", "b"]);
    queue.close();
  });

  it("keeps a message the member answers with 408 or 429 (try later) instead of failing it", async () => {
    for (const status of [408, 429]) {
      const { held, parts } = await against(status);
      const failed: string[] = [];
      const queue = createMessageQueue({ held, ...parts, onFailed: (_name, kept) => { failed.push(kept.clientMessageId); } });
      held.hold(MEMBER, message("a"));
      await queue.replay(MEMBER);
      expect(keptIds(held)).toEqual(["a"]);
      expect(failed).toEqual([]);
      queue.close();
    }
  });

  it("stays up when the outcome cannot be written, does not send the taken message again and records it once writes work", async () => {
    const { target, held, parts, folder } = await against(200);
    const queue = createMessageQueue({ held, ...parts });
    held.hold(MEMBER, message("a"));
    chmodSync(folder, READ_ONLY);
    try {
      await queue.replay(MEMBER);
      expect(sentIds(target)).toEqual(["a"]);
      expect(held.outcomes("phone").map((entry) => entry.state)).toEqual(["held"]);
    } finally {
      chmodSync(folder, WRITABLE);
    }
    await waitUntil(() => held.outcomes("phone").some((entry) => entry.state === "delivered"));
    expect(sentIds(target)).toEqual(["a"]);
    expect(createHeldMessages(join(folder, "hub-messages.json"), { now: () => T0 }).list(MEMBER)).toEqual([]);
    queue.close();
  });
});
