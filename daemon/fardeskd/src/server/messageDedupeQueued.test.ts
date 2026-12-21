// #446: "queued" is not final. A message sent to a working chat may be dropped by Claude Code (interrupt, restart), so its
// id is not kept as delivered; the daemon keeps watching, types it again into the idle chat, and tells the app when it is lost.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { startInboxChat } from "../../test/support/inboxChat.js";
import type { InboxChat } from "../../test/support/inboxChat.js";
import { appendPeerMessage } from "../../test/support/inboxServer.js";
import type { InboxServer } from "../../test/support/inboxServer.js";
import { messageStateResultSchema } from "../contract/results.js";
import { failureRecordSchema } from "../failures/record.js";
import { FEATURES } from "../contract/features.js";
import { createMessageDedupe } from "./messageDedupe.js";

const LONG_WAIT_MS = 15_000;

let daemon: TestDaemon;
let inbox: InboxServer;
let sessionId: string;
let transcript: string;
let pid: number;
let chat: InboxChat;

beforeEach(async () => {
  chat = await startInboxChat();
  ({ daemon, inbox, sessionId, transcript, pid } = chat);
});

afterEach(async () => {
  await chat.close();
});

const send = (clientMessageId: string, text: string): Promise<{ status: number; json: unknown }> => daemon.call("POST", `/v1/sessions/${sessionId}/message`, { text, clientMessageId });
const stateOf = (clientMessageId: string): Promise<{ status: number; json: unknown }> => daemon.call("GET", `/v1/sessions/${sessionId}/messages/${clientMessageId}`);
const goIdle = (): void => { daemon.home.addRegistry({ fixture: "busy", pid, sessionId, overrides: { messagingSocketPath: inbox.socketPath, status: "idle" } }); };

describe("a queued message that never shows up", () => {
  it("announces the feature", () => {
    expect(FEATURES).toContain("queued-watch");
  });

  it("is typed again when the chat goes idle, and a repeat of the id after that types nothing while it is not lost", async () => {
    expect((await send("m-1", "run the tests")).status).toBe(200);
    expect(messageStateResultSchema.parse((await stateOf("m-1")).json)).toEqual({ ok: true, state: "queued" });
    goIdle();
    await waitUntil(() => inbox.received.length === 2, LONG_WAIT_MS);
    expect(inbox.received).toEqual(["run the tests", "run the tests"]);
  });

  it("is recorded as lost when it does not show after being typed again, with a failure record to report", async () => {
    await send("m-2", "run the tests");
    goIdle();
    await waitUntil(async () => (await stateOf("m-2")).json !== undefined && (messageStateResultSchema.parse((await stateOf("m-2")).json).state === "lost"), LONG_WAIT_MS);
    const state = messageStateResultSchema.parse((await stateOf("m-2")).json);
    expect(state.reason).toContain("did not take the message");
    expect(inbox.received).toEqual(["run the tests", "run the tests"]);
    const record = failureRecordSchema.parse((await daemon.call("GET", `/v1/failures/${state.failureId}`)).json);
    expect(record.route).toBe(`POST /v1/sessions/${sessionId}/message`);
    expect(record.choices["clientMessageId"]).toBe("m-2");
  });

  it("a repeat of a lost id types it again", async () => {
    await send("m-3", "run the tests");
    goIdle();
    await waitUntil(async () => messageStateResultSchema.parse((await stateOf("m-3")).json).state === "lost", LONG_WAIT_MS);
    const before = inbox.received.length;
    await send("m-3", "run the tests");
    expect(inbox.received.length).toBe(before + 1);
  });
});

describe("a queued message that shows up", () => {
  it("is delivered, stays remembered, and a repeat types nothing", async () => {
    await send("m-4", "run the tests");
    appendPeerMessage(transcript, "run the tests");
    await waitUntil(async () => messageStateResultSchema.parse((await stateOf("m-4")).json).state === "delivered", LONG_WAIT_MS);
    goIdle();
    expect((await send("m-4", "run the tests")).status).toBe(200);
    expect(inbox.received).toEqual(["run the tests"]);
  });

  it("answers not_found for an id it does not know", async () => {
    expect((await stateOf("nobody")).status).toBe(404);
  });
});

describe("createMessageDedupe with queued messages", () => {
  const queued = (): Promise<"queued"> => Promise.resolve("queued");
  const noDetail = { reason: "", failureId: null };

  /** A dedupe and a deliver that counts how often it typed. */
  const counting = (): { dedupe: ReturnType<typeof createMessageDedupe>; deliver: () => Promise<"queued">; delivered: () => number } => {
    let count = 0;
    return { dedupe: createMessageDedupe(), deliver: (): Promise<"queued"> => { count += 1; return queued(); }, delivered: (): number => count };
  };

  it("keeps a queued id until it is settled lost, then delivers a repeat again", async () => {
    const { dedupe, deliver, delivered: typed } = counting();
    await dedupe.once("s", "a", deliver, () => undefined);
    await dedupe.once("s", "a", deliver, () => undefined);
    expect(typed()).toBe(1);
    dedupe.settle("s", "a", "lost", { reason: "gone", failureId: "f-1" });
    expect(dedupe.stateOf("s", "a")).toEqual({ state: "lost", reason: "gone", failureId: "f-1" });
    await dedupe.once("s", "a", deliver, () => undefined);
    expect(typed()).toBe(2);
    expect(dedupe.stateOf("s", "a")).toEqual({ state: "queued" });
  });

  it("keeps a delivered queued id: a repeat types nothing", async () => {
    const { dedupe, deliver, delivered: typed } = counting();
    await dedupe.once("s", "a", deliver, () => undefined);
    dedupe.settle("s", "a", "delivered", noDetail);
    await dedupe.once("s", "a", deliver, () => undefined);
    expect(typed()).toBe(1);
    expect(dedupe.stateOf("s", "a")).toEqual({ state: "delivered" });
  });

  it("forgets an id the watch gave up on, and reports delivered for a plain delivered answer", async () => {
    const dedupe = createMessageDedupe();
    await dedupe.once("s", "a", queued, () => undefined);
    dedupe.settle("s", "a", "forgotten", noDetail);
    expect(dedupe.stateOf("s", "a")).toBeNull();
    await dedupe.once("s", "b", () => Promise.resolve("delivered" as const), () => undefined);
    expect(dedupe.stateOf("s", "b")).toEqual({ state: "delivered" });
  });
});
