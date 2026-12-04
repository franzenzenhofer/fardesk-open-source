// The pushes for a session that sits stuck without a request the phone could answer: a wait at the computer, a stall.
import { describe, expect, it } from "vitest";
import { sleep, waitUntil } from "../../test/support/env.js";
import { ALL, TOKEN_A, payload, register, session, setup } from "../../test/support/notifierRig.js";
import type { SessionSummary } from "../contract/schema.js";

describe("a session that sits stuck", () => {
  it("pushes once when a session has waited at the computer for longer than a moment, naming what it waits for", async () => {
    const current = new Map<string, SessionSummary>();
    const { bus, sandbox, devices } = await setup({ current });
    register(devices, TOKEN_A, ["question"]);
    const waiting: SessionSummary = { ...session("waiting", "s1", "Needs you at the computer: trust this folder"), waitingFor: "terminal" };
    current.set("s1", waiting);
    bus.publish({ type: "session", session: waiting });
    bus.publish({ type: "session", session: { ...waiting, updatedAt: "2026-11-15T10:00:01.000Z" } });
    await waitUntil(() => sandbox.requests.length === 1);
    expect(payload(sandbox).aps).toMatchObject({ alert: { title: "Title of s1", body: "Needs you at the computer: trust this folder" }, category: "TERMINAL" });
    await sleep(80);
    expect(sandbox.requests).toHaveLength(1);
  });

  it("does not push a wait at the computer that ended before the moment passed", async () => {
    const current = new Map<string, SessionSummary>();
    const { bus, sandbox, devices } = await setup({ current });
    register(devices, TOKEN_A, ALL);
    const waiting: SessionSummary = { ...session("waiting"), waitingFor: "terminal" };
    current.set("s1", session("idle"));
    bus.publish({ type: "session", session: waiting });
    bus.publish({ type: "session", session: session("idle") });
    await sleep(80);
    expect(sandbox.requests).toHaveLength(0);
  });

  it("#260: does not push a wait at the computer the owner dismissed before the moment passed, and pushes the next wait", async () => {
    const current = new Map<string, SessionSummary>();
    const { bus, sandbox, devices } = await setup({ current });
    register(devices, TOKEN_A, ALL);
    const waiting: SessionSummary = { ...session("waiting", "s1", "Needs you at the computer: dialog open"), waitingFor: "terminal", attentionId: "a".repeat(32) };
    const dismissed: SessionSummary = { ...waiting, attentionDismissed: true };
    current.set("s1", dismissed);
    bus.publish({ type: "session", session: waiting });
    bus.publish({ type: "session", session: dismissed });
    await sleep(80);
    expect(sandbox.requests).toHaveLength(0);
    const next: SessionSummary = { ...waiting, attentionId: "b".repeat(32) };
    current.set("s1", next);
    bus.publish({ type: "session", session: next });
    await waitUntil(() => sandbox.requests.length === 1);
  });

  it("pushes once when a working session stalls, and again only after it moved and stalled anew", async () => {
    const { bus, sandbox, devices } = await setup({ current: new Map() });
    register(devices, TOKEN_A, ALL);
    const stalledSince = new Date(Date.now() - 12 * 60_000).toISOString();
    const stalled: SessionSummary = { ...session("working", "s1", "Running the build"), stalledSince };
    bus.publish({ type: "session", session: session("working", "s1", "Running the build") });
    bus.publish({ type: "session", session: stalled });
    bus.publish({ type: "session", session: { ...stalled, muted: true } });
    await waitUntil(() => sandbox.requests.length === 1);
    expect(payload(sandbox).aps).toMatchObject({ alert: { body: "No progress for 12 min: Running the build" }, category: "TERMINAL" });
    await sleep(50);
    expect(sandbox.requests).toHaveLength(1);
    bus.publish({ type: "session", session: session("working", "s1", "Running the build") });
    bus.publish({ type: "session", session: stalled });
    await waitUntil(() => sandbox.requests.length === 2);
  });

  it("#236: never pushes a stall on its first sight of a session that just started working (a chat resumed after days)", async () => {
    const { bus, sandbox, devices } = await setup({ current: new Map() });
    register(devices, TOKEN_A, ALL);
    const daysAgo = new Date(Date.now() - 3 * 24 * 3_600_000).toISOString();
    const resumed: SessionSummary = { ...session("working", "s1", "Coordinator"), stalledSince: daysAgo };
    bus.publish({ type: "session", session: session("idle", "s1", "Coordinator") });
    bus.publish({ type: "session", session: resumed });
    bus.publish({ type: "session", session: session("working", "s1", "Coordinator") });
    bus.publish({ type: "session", session: { ...session("working", "s2", "Seen first while working"), stalledSince: daysAgo } });
    await sleep(80);
    expect(sandbox.requests).toHaveLength(0);
  });
});
