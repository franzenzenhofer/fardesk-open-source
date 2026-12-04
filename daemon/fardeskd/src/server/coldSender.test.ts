// L-6: a message held for the cold question remembers the device that sent it. When that device is revoked or signs
// out (here, or on the hub, which tells its members), the message is dropped and the question's row says so; the row
// carries the words of every held message, so the card shows what an answer sends.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pairAs } from "../../test/support/auth.js";
import { TEST_TOKEN, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { startInbox } from "../../test/support/inboxServer.js";
import type { InboxServer } from "../../test/support/inboxServer.js";
import type { Activity } from "../contract/schema.js";
import { MAX_HELD_TEXT, SENDER_GONE_REASON } from "../permissions/coldGate.js";
import { ACTING_DEVICE_HEADER } from "./context.js";

let daemon: TestDaemon;
let inbox: InboxServer;
let sessionId: string;

beforeEach(async () => {
  // Fixture transcripts are days old: with the question on and no size floor, every message to the idle chat waits.
  daemon = await startTestDaemon({ coldResume: { ask: true, afterMinutes: 1, minTokens: 0 } });
  inbox = await startInbox(false, null);
  const added = daemon.home.addTranscript({ fixture: "02-interrupt-denied-bash-error" });
  daemon.home.addRegistry({ fixture: "idle", sessionId: added.sessionId, overrides: { messagingSocketPath: inbox.socketPath, status: "idle" } });
  sessionId = added.sessionId;
  await waitUntil(() => daemon.services.sessions().some((session) => session.id === sessionId && session.status === "idle"));
});

afterEach(async () => {
  await daemon.close();
  await inbox.close();
});

const pairDevice = async (name: string): Promise<{ token: string; deviceId: string }> => pairAs(daemon, name);

async function send(token: string, text: string, clientMessageId: string): Promise<void> {
  const response = await daemon.call("POST", `/v1/sessions/${sessionId}/message`, { text, clientMessageId }, token);
  expect(response).toMatchObject({ status: 200, json: { ok: true, queued: true } });
}

type Dialog = Extract<Activity, { kind: "dialog" }>;
const question = (): Dialog | undefined =>
  daemon.services.activity(sessionId, { limit: 200 }).items.flatMap((item) => (item.kind === "dialog" ? [item] : [])).at(-1);

describe("a held message and the device that sent it", () => {
  it("shows the words of every held message on the question's row, cut to a sensible length", async () => {
    const phone = await pairDevice("Phone");
    await send(phone.token, "first words", "c1");
    await send(phone.token, "x".repeat(MAX_HELD_TEXT * 2), "c2");
    const messages = question()?.messages ?? [];
    expect(messages[0]).toEqual({ clientMessageId: "c1", state: "held", text: "first words" });
    expect(messages[1]?.text?.length).toBe(MAX_HELD_TEXT);
  });

  it("drops what a revoked device sent, says not sent with the reason, and sends only the rest on Resume", async () => {
    const phone = await pairDevice("Phone");
    const laptop = await pairDevice("Laptop");
    await send(phone.token, "from the phone", "c1");
    await send(laptop.token, "from the laptop", "c2");
    expect((await daemon.call("POST", "/v1/auth/revoke", { device: phone.deviceId }, TEST_TOKEN)).status).toBe(200);
    await waitUntil(() => question()?.messages?.[0]?.state === "not_sent");
    expect(question()).toMatchObject({
      state: "pending",
      messages: [
        { clientMessageId: "c1", state: "not_sent", reason: SENDER_GONE_REASON, text: "from the phone" },
        { clientMessageId: "c2", state: "held", text: "from the laptop" },
      ],
    });
    const requestId = question()?.requestId ?? "";
    expect((await daemon.call("POST", `/v1/sessions/${sessionId}/dialog/${requestId}`, { answer: "resume" }, laptop.token)).status).toBe(200);
    await waitUntil(() => inbox.received.length === 1);
    expect(inbox.received).toEqual(["from the laptop"]);
  });

  it("ends the question when the only sender signs out: nothing is left to send", async () => {
    const phone = await pairDevice("Phone");
    await send(phone.token, "only from the phone", "c1");
    expect((await daemon.call("POST", "/v1/auth/logout", { apnsToken: null }, phone.token)).status).toBe(200);
    await waitUntil(() => question()?.state !== "pending");
    expect(question()?.messages).toEqual([{ clientMessageId: "c1", state: "not_sent", reason: SENDER_GONE_REASON, text: "only from the phone" }]);
    expect(inbox.received).toEqual([]);
  });

  it("drops what a device sent through the hub when the hub says that device is gone; the machine's own messages stay", async () => {
    const throughHub = async (text: string, clientMessageId: string, acting: string | null): Promise<void> => {
      const headers = acting === null ? {} : { [ACTING_DEVICE_HEADER]: acting };
      const response = await daemon.fetch(`/v1/sessions/${sessionId}/message`, { method: "POST", headers: { authorization: `Bearer ${TEST_TOKEN}`, "content-type": "application/json", ...headers }, body: JSON.stringify({ text, clientMessageId }) });
      expect(response.status).toBe(200);
    };
    await throughHub("from a phone on the hub", "c1", "dev-on-the-hub");
    await throughHub("from the machine itself", "c2", null);
    expect((await daemon.call("POST", "/v1/push/forget", { deviceIds: ["dev-on-the-hub", "master"], apnsTokens: [] }, TEST_TOKEN)).status).toBe(200);
    await waitUntil(() => question()?.messages?.[0]?.state === "not_sent");
    expect(question()?.messages?.map((message) => message.state)).toEqual(["not_sent", "held"]);
  });
});
