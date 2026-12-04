// An owner action through the hub is tried against the member, never refused only from the hub's last probe (#bug: an
// answer to a question was refused with "is offline" two seconds before the next probe found the member back). Against
// real daemons: a member the hub last counted away but that answers again gets the action; one that still does not
// answer is refused in plain words, with when it last answered as its own field for the app to show in local time.
import { afterEach, describe, expect, it } from "vitest";
import { errorResponseSchema } from "../contract/schema.js";
import { addIdleSession, hubConfig } from "../../test/support/hubRig.js";
import { restartTestDaemon, startTestDaemon, TEST_TOKEN } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil, waitUntilAsync } from "../../test/support/env.js";
import { RECHECK_TIMEOUT_MS } from "./probe.js";

const MEMBER = "Peer A";
// The hub's background probe runs once at the start and then not again during a test: its flag stays as it was.
const NEVER_AGAIN_MS = 600_000;
const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const open: TestDaemon[] = [];

afterEach(async () => {
  for (const daemon of open.splice(0).reverse()) await daemon.close();
});

async function started(daemon: Promise<TestDaemon>): Promise<TestDaemon> {
  const running = await daemon;
  open.push(running);
  return running;
}

async function memberState(hub: TestDaemon): Promise<{ online: boolean; lastSeen: string | null; reason: string | null }> {
  const state = (await hub.call("GET", "/v1/hub")).json as { machines: { name: string; online: boolean; lastSeen: string | null; reason: string | null }[] };
  const member = state.machines.find((machine) => machine.name === MEMBER);
  if (member === undefined) throw new Error("the hub does not list the member");
  return member;
}

async function label(hub: TestDaemon, machine: string, sessionId: string): Promise<{ status: number; json: unknown }> {
  const headers = { authorization: `Bearer ${TEST_TOKEN}`, "content-type": "application/json" };
  const response = await hub.fetch(`/m/${encodeURIComponent(machine)}/v1/sessions/${sessionId}/label`, { method: "POST", headers, body: JSON.stringify({ pinned: true }) });
  return { status: response.status, json: await response.json() };
}

describe("an action through the hub for a member it last counted away", () => {
  it("reaches the member when the member answers again, before the next background probe", async () => {
    const member = await started(startTestDaemon({ name: MEMBER }));
    const sessionId = await addIdleSession(member);
    const port = Number(new URL(member.url).port);
    await member.stop();
    const hub = await started(startTestDaemon({ ...(await hubConfig(member.url)), hub: { enabled: true, probeMs: NEVER_AGAIN_MS } }));
    await waitUntilAsync(async () => (await memberState(hub)).reason === "daemon-not-running");
    expect((await memberState(hub)).online).toBe(false);
    const back = await started(restartTestDaemon(member, { name: MEMBER }, {}, { port }));
    await waitUntil(() => back.services.sessions().some((session) => session.id === sessionId));
    const answer = await label(hub, MEMBER, sessionId);
    expect(answer).toEqual({ status: 200, json: { ok: true } });
    expect(back.services.sessions().find((session) => session.id === sessionId)?.label.pinned).toBe(true);
    expect((await memberState(hub)).online).toBe(true);
  });

  it("is refused in plain words when the member still does not answer, with when it last answered as a field", async () => {
    const member = await started(startTestDaemon({ name: MEMBER }));
    const sessionId = await addIdleSession(member);
    const hub = await started(startTestDaemon({ ...(await hubConfig(member.url)), hub: { enabled: true, probeMs: 100 } }));
    await waitUntilAsync(async () => (await memberState(hub)).online);
    await member.stop();
    await waitUntilAsync(async () => !(await memberState(hub)).online);
    const { lastSeen } = await memberState(hub);
    const startedAt = Date.now();
    const refused = await label(hub, MEMBER, sessionId);
    expect(Date.now() - startedAt).toBeLessThan(RECHECK_TIMEOUT_MS);
    expect(refused.status).toBe(503);
    const error = errorResponseSchema.parse(refused.json).error;
    expect(error.code).toBe("machine_offline");
    expect(error.message).toMatch(/^The hub could not reach Peer A\. /);
    expect(error.message).not.toMatch(ISO_TIME);
    expect(error.lastAnswered).toBe(lastSeen);
    expect(lastSeen).toMatch(ISO_TIME);
  });

  it("says so when the member never answered since the hub started", async () => {
    const member = await started(startTestDaemon({ name: MEMBER }));
    const hub = await started(startTestDaemon(await hubConfig(member.url)));
    const refused = await label(hub, "dead", "x");
    expect(refused.status).toBe(503);
    const error = errorResponseSchema.parse(refused.json).error;
    expect(error.message).toMatch(/^The hub could not reach dead\. /);
    expect(error.message).toContain("It has not answered since the hub started.");
    expect(error.lastAnswered).toBeUndefined();
  });
});
