// The hub keeps a message for a computer that is away (#261), against two real daemons: the app's ask (the header) gets
// 202 and the message waits in the hub's state file, over a restart of the hub; when the computer is back the hub hands it
// over once, with the same client message id, and the app reads what became of it. Without the ask: 503 as before.
import { afterEach, describe, expect, it } from "vitest";
import { HUB_QUEUE_ASK, HUB_QUEUE_HEADER, hubMessageListSchema } from "../contract/hubMessages.js";
import { machineSchema, messageResultSchema } from "../contract/schema.js";
import { pairAs } from "../../test/support/auth.js";
import { hubConfig } from "../../test/support/hubRig.js";
import { restartTestDaemon, startTestDaemon, TEST_TOKEN } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil, waitUntilAsync } from "../../test/support/env.js";
import { startInbox } from "../../test/support/inboxServer.js";
import type { InboxServer } from "../../test/support/inboxServer.js";

const MEMBER = "Peer A";
// The hub's background probe runs once at the start and then not again during a test: its flag stays as it was.
const NEVER_AGAIN_MS = 600_000;
const open: { daemons: TestDaemon[]; inbox: InboxServer | null } = { daemons: [], inbox: null };

afterEach(async () => {
  for (const daemon of open.daemons.splice(0).reverse()) await daemon.close();
  await open.inbox?.close();
  open.inbox = null;
});

type Rig = { member: TestDaemon; hub: TestDaemon; hubOverrides: Record<string, unknown>; inbox: InboxServer; sessionId: string };

/** A member with one busy chat whose inbox records what reaches Claude. */
async function memberWithChat(): Promise<Omit<Rig, "hub" | "hubOverrides">> {
  const inbox = await startInbox(false, null);
  open.inbox = inbox;
  const member = await startTestDaemon({ name: MEMBER });
  open.daemons.push(member);
  const { sessionId } = member.home.addTranscript({ fixture: "02-interrupt-denied-bash-error" });
  member.home.addRegistry({ fixture: "busy", sessionId, overrides: { messagingSocketPath: inbox.socketPath, status: "busy" } });
  await waitUntil(() => member.services.sessions().some((session) => session.id === sessionId));
  return { member, inbox, sessionId };
}

/** The member's chat, and a hub that sees the member online. */
async function rig(): Promise<Rig> {
  const { member, inbox, sessionId } = await memberWithChat();
  const hubOverrides = await hubConfig(member.url);
  const hub = await startTestDaemon(hubOverrides);
  open.daemons.push(hub);
  await waitForMember(hub, true);
  return { member, hub, hubOverrides, inbox, sessionId };
}

async function waitForMember(hub: TestDaemon, online: boolean): Promise<void> {
  await waitUntilAsync(async () => {
    const state = (await hub.call("GET", "/v1/hub")).json as { machines: { name: string; online: boolean }[] };
    return state.machines.some((machine) => machine.name === MEMBER && machine.online === online);
  }, 15_000);
}

/** The member comes back on its old address (same port, same home and state). */
async function bringBack(member: TestDaemon): Promise<TestDaemon> {
  const back = await restartTestDaemon(member, { name: MEMBER }, {}, { port: Number(new URL(member.url).port) });
  open.daemons.push(back);
  return back;
}

type Send = { sessionId: string; clientMessageId: string; ask: boolean; text?: string; token?: string };

async function sendTo(hub: TestDaemon, { sessionId, clientMessageId, ask, text = "go on", token = TEST_TOKEN }: Send): Promise<{ status: number; json: unknown }> {
  const headers: Record<string, string> = { authorization: `Bearer ${token}`, "content-type": "application/json", ...(ask ? { [HUB_QUEUE_HEADER]: HUB_QUEUE_ASK } : {}) };
  const response = await hub.fetch(`/m/${encodeURIComponent(MEMBER)}/v1/sessions/${sessionId}/message`, { method: "POST", headers, body: JSON.stringify({ text, clientMessageId }) });
  return { status: response.status, json: await response.json() };
}

async function outcomes(hub: TestDaemon): Promise<{ clientMessageId: string; state: string; reason?: string | undefined }[]> {
  return hubMessageListSchema.parse((await hub.call("GET", "/v1/hub/messages")).json).messages;
}

describe("hub message queue", () => {
  it("announces the feature on the hub's own machine", async () => {
    const { hub } = await rig();
    const machine = machineSchema.parse((await hub.call("GET", "/v1/machine")).json);
    expect(machine.features).toContain("hub-message-queue");
  });

  it("keeps a message for an offline member and hands it over exactly once when the member is back", async () => {
    const { member, hub, inbox, sessionId } = await rig();
    await member.stop();
    await waitForMember(hub, false);
    const first = await sendTo(hub, { sessionId: sessionId, clientMessageId: "m-1", ask: true });
    expect(first.status).toBe(202);
    expect(messageResultSchema.parse(first.json)).toEqual({ ok: true, heldOnHub: { hub: "hub-box", machine: MEMBER, sessionId, clientMessageId: "m-1" } });
    // The app sent it again (its answer was lost): still one message.
    expect((await sendTo(hub, { sessionId: sessionId, clientMessageId: "m-1", ask: true })).status).toBe(202);
    expect(await outcomes(hub)).toEqual([expect.objectContaining({ clientMessageId: "m-1", state: "held", sessionId, machine: MEMBER })]);
    await bringBack(member);
    await waitUntil(() => inbox.received.length > 0, 15_000);
    await waitUntilAsync(async () => (await outcomes(hub)).some((entry) => entry.state === "delivered"), 15_000);
    expect(await outcomes(hub)).toEqual([expect.objectContaining({ clientMessageId: "m-1", state: "delivered" })]);
    // The same id once more, now that the member is online: its own check drops the repeat.
    const repeat = await sendTo(hub, { sessionId: sessionId, clientMessageId: "m-1", ask: true });
    expect(repeat.status).toBe(200);
    expect(inbox.received).toEqual(["go on"]);
  });

  it("drops a message it keeps for a device that is revoked before the member is back, and hands the others over (DHP-4)", async () => {
    const { member, hub, inbox, sessionId } = await rig();
    const phone = await pairAs(hub, "Lost Phone");
    await member.stop();
    await waitForMember(hub, false);
    expect((await sendTo(hub, { sessionId, clientMessageId: "lost-1", ask: true, text: "from the lost phone", token: phone.token })).status).toBe(202);
    expect((await sendTo(hub, { sessionId, clientMessageId: "owner-1", ask: true, text: "from the owner" })).status).toBe(202);
    expect((await hub.call("POST", "/v1/auth/revoke", { device: phone.deviceId })).status).toBe(200);
    await bringBack(member);
    await waitUntil(() => inbox.received.includes("from the owner"), 15_000);
    expect(inbox.received).toEqual(["from the owner"]);
  });

  it("answers 503 as before when the app does not ask the hub to keep it", async () => {
    const { member, hub, sessionId } = await rig();
    await member.stop();
    await waitForMember(hub, false);
    const answer = await sendTo(hub, { sessionId: sessionId, clientMessageId: "m-2", ask: false });
    expect(answer.status).toBe(503);
    expect(answer.json).toMatchObject({ error: { code: "machine_offline" } });
    expect(await outcomes(hub)).toEqual([]);
  });

  it("keeps the queue over a restart of the hub, in the order the messages came", async () => {
    const { member, hub, hubOverrides, inbox, sessionId } = await rig();
    await member.stop();
    await waitForMember(hub, false);
    expect((await sendTo(hub, { sessionId: sessionId, clientMessageId: "a", ask: true, text: "first words" })).status).toBe(202);
    expect((await sendTo(hub, { sessionId: sessionId, clientMessageId: "b", ask: true, text: "second words" })).status).toBe(202);
    const restarted = await restartTestDaemon(hub, hubOverrides);
    open.daemons.push(restarted);
    expect((await outcomes(restarted)).map((entry) => [entry.clientMessageId, entry.state])).toEqual([["a", "held"], ["b", "held"]]);
    await bringBack(member);
    await waitUntil(() => inbox.received.length === 2, 15_000);
    expect(inbox.received).toEqual(["first words", "second words"]);
  });

  it("turns a refusal of the member (4xx) into a failed outcome with the member's reason", async () => {
    const { member, hub } = await rig();
    await member.stop();
    await waitForMember(hub, false);
    expect((await sendTo(hub, { sessionId: "no-such-chat", clientMessageId: "gone-1", ask: true })).status).toBe(202);
    await bringBack(member);
    await waitUntilAsync(async () => (await outcomes(hub)).some((entry) => entry.state === "failed"), 15_000);
    const [failed] = await outcomes(hub);
    expect(failed).toMatchObject({ clientMessageId: "gone-1", state: "failed" });
    expect(failed?.reason).toContain("no-such-chat");
  });

  it("sends a message that comes after the member is back behind the one the hub kept for the same chat", async () => {
    const { member, hub, inbox, sessionId } = await rig();
    await member.stop();
    await waitForMember(hub, false);
    expect((await sendTo(hub, { sessionId: sessionId, clientMessageId: "x-1", ask: true, text: "older words" })).status).toBe(202);
    await bringBack(member);
    await waitUntilAsync(async () => (await outcomes(hub)).some((entry) => entry.state === "delivered"), 15_000);
    expect((await sendTo(hub, { sessionId: sessionId, clientMessageId: "x-2", ask: true, text: "newer words" })).status).toBe(200);
    expect(inbox.received).toEqual(["older words", "newer words"]);
  });

  it("hands a message to a member that answers again at once, while the hub's flag still says away (#263)", async () => {
    const { member, inbox, sessionId } = await memberWithChat();
    await member.stop();
    const hub = await startTestDaemon({ ...(await hubConfig(member.url)), hub: { enabled: true, probeMs: NEVER_AGAIN_MS } });
    open.daemons.push(hub);
    await waitUntilAsync(async () => {
      const state = (await hub.call("GET", "/v1/hub")).json as { machines: { name: string; reason?: string }[] };
      return state.machines.some((machine) => machine.name === MEMBER && machine.reason === "daemon-not-running");
    });
    const back = await bringBack(member);
    await waitUntil(() => back.services.sessions().some((session) => session.id === sessionId));
    const answer = await sendTo(hub, { sessionId, clientMessageId: "back-1", ask: true, text: "you are back" });
    expect(answer.status).toBe(200);
    expect(inbox.received).toEqual(["you are back"]);
    expect(await outcomes(hub)).toEqual([]);
  });
});
