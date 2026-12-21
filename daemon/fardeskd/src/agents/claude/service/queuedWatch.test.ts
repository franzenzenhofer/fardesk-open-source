// #446: a message answered "queued" is watched until it shows in the transcript; a chat that goes idle without it gets it
// typed once more, and when that fails too the message is lost. Real transcript files, real timers with short values.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { SessionStatus } from "../../../contract/schema.js";
import { createLogger } from "../../../core/log.js";
import type { MessageFate } from "../../types.js";
import { makeTempDir, sleep, waitUntil } from "../../../../test/support/env.js";
import { createQueueWatch, type QueueWatch, type Retyped } from "./queuedWatch.js";

const TEXT = "please run the tests";
const TIMING = { tickMs: 10, idleGraceMs: 40, maxAgeMs: 60_000, maxMessages: 3 };
const userLine = (text: string): string => `${JSON.stringify({ type: "user", message: { content: text } })}\n`;

type Settled = { fate: MessageFate; reason: string };

class Rig {
  readonly transcript = join(makeTempDir("fd-queued-"), "t.jsonl");
  status: SessionStatus | null = "working";
  retyped = 0;
  /** What typing the text again does: write it into the transcript, write nothing, or fail. */
  retypeAction: "shows" | "silent" | "fails" = "shows";
  readonly settled: Settled[] = [];
  readonly watch: QueueWatch;

  constructor(timing = TIMING) {
    writeFileSync(this.transcript, "");
    this.watch = createQueueWatch({
      statusOf: () => this.status,
      poll: () => undefined,
      retype: (_sessionId, text) => this.retype(text),
      now: Date.now,
      log: createLogger(() => undefined, () => new Date()),
      timing,
    });
  }

  private retype(text: string): Promise<Retyped> {
    this.retyped += 1;
    if (this.retypeAction === "fails") return Promise.reject(new Error("the terminal took nothing"));
    const mark = readFileSync(this.transcript, "utf8").length;
    if (this.retypeAction === "shows") appendFileSync(this.transcript, userLine(text));
    const readLines = (): string[] => readFileSync(this.transcript, "utf8").slice(mark).split("\n");
    return Promise.resolve({ outcome: this.retypeAction === "shows" ? "delivered" : "queued", readLines });
  }

  add(sessionId = "s1"): void {
    this.watch.watch({ sessionId, text: TEXT, readLines: () => readFileSync(this.transcript, "utf8").split("\n"), settle: (fate, reason) => { this.settled.push({ fate, reason }); } });
  }
}

let rig: Rig;
afterEach(() => { rig.watch.close(); });

describe("queued message watch", () => {
  it("settles delivered when the transcript shows the message while the chat still works", async () => {
    rig = new Rig();
    rig.add();
    appendFileSync(rig.transcript, userLine(TEXT));
    await waitUntil(() => rig.settled.length === 1);
    expect(rig.settled[0]?.fate).toBe("delivered");
    expect(rig.retyped).toBe(0);
    expect(rig.watch.size()).toBe(0);
  });

  it("types the message again when the chat goes idle without it, and settles delivered when it shows", async () => {
    rig = new Rig();
    rig.add();
    rig.status = "idle";
    await waitUntil(() => rig.settled.length === 1);
    expect(rig.retyped).toBe(1);
    expect(rig.settled[0]).toEqual({ fate: "delivered", reason: "typed again into the idle chat" });
  });

  it("does not type again while the chat works, however long it takes", async () => {
    rig = new Rig();
    rig.add();
    await sleep(150);
    expect(rig.retyped).toBe(0);
    expect(rig.settled).toEqual([]);
    expect(rig.watch.size()).toBe(1);
  });

  it("does not type again when the message shows up during the idle grace", async () => {
    rig = new Rig();
    rig.add();
    rig.status = "idle";
    await sleep(15);
    appendFileSync(rig.transcript, userLine(TEXT));
    await waitUntil(() => rig.settled.length === 1);
    expect(rig.retyped).toBe(0);
    expect(rig.settled[0]?.fate).toBe("delivered");
  });

  it("settles lost when typing it again fails", async () => {
    rig = new Rig();
    rig.retypeAction = "fails";
    rig.add();
    rig.status = "idle";
    await waitUntil(() => rig.settled.length === 1);
    expect(rig.settled[0]?.fate).toBe("lost");
    expect(rig.settled[0]?.reason).toContain("the terminal took nothing");
  });

  it("types it only once: still missing at the next idle means lost", async () => {
    rig = new Rig();
    rig.retypeAction = "silent";
    rig.add();
    rig.status = "idle";
    await sleep(80);
    rig.status = "working";
    await sleep(30);
    rig.status = "idle";
    await waitUntil(() => rig.settled.length === 1);
    expect(rig.retyped).toBe(1);
    expect(rig.settled[0]).toEqual({ fate: "lost", reason: "the chat went idle twice without showing the message" });
  });

  it("settles lost, without typing, when the chat ended or is gone", async () => {
    rig = new Rig();
    rig.add("a");
    rig.add("b");
    rig.status = "ended";
    await waitUntil(() => rig.settled.length === 2);
    expect(rig.settled.map((entry) => entry.fate)).toEqual(["lost", "lost"]);
    expect(rig.retyped).toBe(0);
  });

  it("endSession settles only that chat's messages as lost", () => {
    rig = new Rig();
    rig.add("a");
    rig.add("b");
    rig.watch.endSession("a", "the chat was ended");
    expect(rig.settled).toEqual([{ fate: "lost", reason: "the chat was ended" }]);
    expect(rig.watch.size()).toBe(1);
  });

  it("watches a bounded number of messages: the oldest is forgotten", () => {
    rig = new Rig();
    for (let index = 0; index < TIMING.maxMessages + 1; index += 1) rig.add(`s${index}`);
    expect(rig.watch.size()).toBe(TIMING.maxMessages);
    expect(rig.settled).toEqual([{ fate: "forgotten", reason: "too many queued messages to watch" }]);
  });

  it("gives up after the maximum age while the chat works", async () => {
    rig = new Rig({ ...TIMING, maxAgeMs: 30 });
    rig.add();
    await waitUntil(() => rig.settled.length === 1);
    expect(rig.settled[0]?.fate).toBe("forgotten");
  });
});
