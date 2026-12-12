import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { startInbox } from "../../test/support/inboxServer.js";
import type { InboxServer } from "../../test/support/inboxServer.js";
import { messageRequestSchema, messageResultSchema } from "../contract/schema.js";
import { createMessageDedupe, DEDUPE_IDS_PER_SESSION, DEDUPE_MAX_AGE_MS } from "./messageDedupe.js";

const PROMPTING = "02-interrupt-denied-bash-error";
const QUEUED = { ok: true, queued: true };

let daemon: TestDaemon;
let inbox: InboxServer;
let sessionId: string;

beforeEach(async () => {
  daemon = await startTestDaemon();
  inbox = await startInbox(false, null);
  const added = daemon.home.addTranscript({ fixture: PROMPTING });
  daemon.home.addRegistry({ fixture: "busy", sessionId: added.sessionId, overrides: { messagingSocketPath: inbox.socketPath, status: "busy" } });
  sessionId = added.sessionId;
  await waitUntil(() => daemon.services.sessions().some((session) => session.id === sessionId));
});

afterEach(async () => {
  await daemon.close();
  await inbox.close();
});

const send = async (body: Record<string, unknown>): Promise<unknown> => {
  const response = await daemon.call("POST", `/v1/sessions/${sessionId}/message`, body);
  expect(response.status).toBe(200);
  return response.json;
};

describe("clientMessageId", () => {
  it("is optional and limited to 1-100 characters in the contract", () => {
    expect(messageRequestSchema.safeParse({ text: "a" }).success).toBe(true);
    expect(messageRequestSchema.safeParse({ text: "a", clientMessageId: "x".repeat(100) }).success).toBe(true);
    expect(messageRequestSchema.safeParse({ text: "a", clientMessageId: "" }).success).toBe(false);
    expect(messageRequestSchema.safeParse({ text: "a", clientMessageId: "x".repeat(101) }).success).toBe(false);
  });

  it("delivers a resent message once and answers the repeat like the first time", async () => {
    const first = await send({ text: "run the tests", clientMessageId: "m-1" });
    const repeat = await send({ text: "run the tests", clientMessageId: "m-1" });
    expect(messageResultSchema.parse(first)).toEqual(QUEUED);
    expect(repeat).toEqual(first);
    expect(inbox.received).toEqual(["run the tests"]);
  });

  it("delivers messages with different ids both", async () => {
    await send({ text: "one", clientMessageId: "m-1" });
    await send({ text: "two", clientMessageId: "m-2" });
    expect(inbox.received).toEqual(["one", "two"]);
  });

  it("delivers every message that has no id, as before", async () => {
    await send({ text: "same words" });
    await send({ text: "same words" });
    expect(inbox.received).toEqual(["same words", "same words"]);
  });
});

describe("createMessageDedupe", () => {
  const deliverOk = (): Promise<"delivered"> => Promise.resolve("delivered");

  it("forgets an id after an hour and keeps only the newest ids of a session", async () => {
    let clock = 0;
    const dedupe = createMessageDedupe(() => clock);
    let delivered = 0;
    const deliver = (): Promise<"delivered"> => { delivered += 1; return deliverOk(); };
    await dedupe.once("s", "a", deliver, () => undefined);
    clock = DEDUPE_MAX_AGE_MS + 1;
    await dedupe.once("s", "a", deliver, () => undefined);
    expect(delivered).toBe(2);
    for (let index = 0; index < DEDUPE_IDS_PER_SESSION + 5; index += 1) await dedupe.once("s", `id-${index}`, deliver, () => undefined);
    const before = delivered;
    await dedupe.once("s", "id-0", deliver, () => undefined);
    expect(delivered).toBe(before + 1);
  });

  it("keeps no entry for a session whose ids all expired or failed", async () => {
    let clock = 0;
    const dedupe = createMessageDedupe(() => clock);
    await dedupe.once("old", "a", deliverOk, () => undefined);
    await expect(dedupe.once("failed", "b", () => Promise.reject(new Error("no")), () => undefined)).rejects.toThrow("no");
    clock = DEDUPE_MAX_AGE_MS + 1;
    await dedupe.once("new", "c", deliverOk, () => undefined);
    expect(dedupe.sessions()).toBe(1);
  });

  it("does not remember an id whose delivery failed, so the retry delivers", async () => {
    const dedupe = createMessageDedupe();
    await expect(dedupe.once("s", "a", () => Promise.reject(new Error("no")), () => undefined)).rejects.toThrow("no");
    await expect(dedupe.once("s", "a", deliverOk, () => undefined)).resolves.toBe("delivered");
  });
});
