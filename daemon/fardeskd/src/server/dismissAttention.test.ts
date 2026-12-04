// Contract test of #260 (feature "dismiss-attention"): the owner dismisses one wait at the computer from the phone.
// Real daemon (hub on, no peers), real Claude home with a live process whose registry says "waiting: dialog open".
// Dismiss by id -> gone from every count; a stale id is refused; a restart keeps the dismissal; the chat waits anew -> it counts again.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { expectApiError, expectApiOk } from "../../test/support/apiAssert.js";
import { restartTestDaemon, startTestDaemon } from "../../test/support/daemon.js";
import type { TestDaemon } from "../../test/support/daemon.js";
import { waitUntil } from "../../test/support/env.js";
import { hubStateSchema, machineSchema, sessionSummarySchema } from "../contract/schema.js";
import type { SessionSummary } from "../contract/schema.js";

const HUB = { hub: { enabled: true, probeMs: 200 } };
const WAIT_STARTED_MS = Date.parse("2026-12-03T09:00:00.000Z");

let daemon: TestDaemon;
let sessionId = "";
let pid = 0;

beforeEach(async () => {
  daemon = await startTestDaemon(HUB);
  pid = 0;
  sessionId = daemon.home.addTranscript({ fixture: "01-simple-session" }).sessionId;
  pid = setRegistry("waiting", WAIT_STARTED_MS);
  await waitUntil(() => current()?.waitingFor === "terminal");
});

afterEach(async () => {
  await daemon.close();
});

/** Writes the chat's registry file as Claude Code does: a status, the detail of a wait, and when that status began. */
function setRegistry(status: string, statusAt: number): number {
  const overrides = { status, waitingFor: status === "waiting" ? "dialog open" : null, statusUpdatedAt: statusAt, updatedAt: statusAt };
  return daemon.home.addRegistry({ fixture: "constructed-waiting", sessionId, ...(pid === 0 ? {} : { pid }), overrides }).pid;
}

const current = (): SessionSummary | undefined => daemon.services.sessions().find((session) => session.id === sessionId);
const listed = async (): Promise<SessionSummary | undefined> => {
  const sessions = (await daemon.call("GET", "/v1/sessions")).json as unknown[];
  return sessions.map((session) => sessionSummarySchema.parse(session)).find((session) => session.id === sessionId);
};
const hubWaiting = async (): Promise<number | undefined> => hubStateSchema.parse((await daemon.call("GET", "/v1/hub")).json).machines[0]?.waiting;
const dismissPath = (): string => `/v1/sessions/${sessionId}/attention/dismiss`;
const stateFile = (): string => join(daemon.config.stateDir, "attention-dismissed.json");

describe("dismissing a wait at the computer (#260)", () => {
  it("is named in /v1/machine", async () => {
    expect(machineSchema.parse((await daemon.call("GET", "/v1/machine")).json).features).toContain("dismiss-attention");
  });

  it("takes this one wait out of every count, keeps it over a restart, and counts the chat again once it waits anew", async () => {
    const before = await listed();
    const attentionId = before?.attentionId;
    expect(before).toMatchObject({ status: "waiting", waitingFor: "terminal", summary: "Needs you at the computer: dialog open" });
    expect(attentionId).toBeDefined();
    expect(before).not.toHaveProperty("attentionDismissed");
    expect(await hubWaiting()).toBe(1);

    await expectApiOk(daemon, dismissPath(), { attentionId });
    // Still waiting at the computer (nothing was typed or closed there), but dismissed: no count holds it.
    expect(await listed()).toMatchObject({ status: "waiting", waitingFor: "terminal", attentionId, attentionDismissed: true });
    expect(await hubWaiting()).toBe(0);
    expect(existsSync(stateFile())).toBe(true);

    daemon = await restartTestDaemon(daemon, HUB);
    await waitUntil(() => current() !== undefined);
    expect(await listed()).toMatchObject({ attentionId, attentionDismissed: true });
    expect(await hubWaiting()).toBe(0);

    // The chat moves on: the wait is over, its dismissal is forgotten.
    setRegistry("busy", WAIT_STARTED_MS + 60_000);
    await waitUntil(() => current()?.status === "working");
    expect(current()).not.toHaveProperty("attentionId");
    await waitUntil(() => !readFileSync(stateFile(), "utf8").includes(sessionId));

    // A new dialog: a new wait with a new id, shown and counted as normal.
    setRegistry("waiting", WAIT_STARTED_MS + 120_000);
    await waitUntil(() => current()?.waitingFor === "terminal");
    const again = await listed();
    expect(again?.attentionId).toBeDefined();
    expect(again?.attentionId).not.toBe(attentionId);
    expect(again).not.toHaveProperty("attentionDismissed");
    expect(await hubWaiting()).toBe(1);

    // The old id names a wait that is over: refused, and the new wait stays counted.
    const message = await expectApiError(daemon, "POST", dismissPath(), 409, "conflict", { attentionId });
    expect(message).toContain("waits anew");
    expect(await hubWaiting()).toBe(1);
  });

  it("refuses a chat that does not wait at the computer, an unknown chat, and a body without an id", async () => {
    setRegistry("idle", WAIT_STARTED_MS + 60_000);
    await waitUntil(() => current()?.status === "idle");
    const message = await expectApiError(daemon, "POST", dismissPath(), 409, "conflict", { attentionId: "f".repeat(32) });
    expect(message).toContain("does not wait at the computer");
    await expectApiError(daemon, "POST", "/v1/sessions/no-such-chat/attention/dismiss", 404, "not_found", { attentionId: "f".repeat(32) });
    await expectApiError(daemon, "POST", dismissPath(), 400, "invalid_request", {});
  });
});
