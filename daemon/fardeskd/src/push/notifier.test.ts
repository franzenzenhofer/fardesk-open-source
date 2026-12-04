import { describe, expect, it } from "vitest";
import { sleep, waitUntil } from "../../test/support/env.js";
import { ALL, NOW, TOKEN_A, TOKEN_B, payload, register, session, setup } from "../../test/support/notifierRig.js";
import type { Activity } from "../contract/schema.js";
import { COLD_WAIT_BODY, DEFAULT_DONE_DELAY_MS, DONE_BODY_MAX_CHARS, REQUEST_BODY_MAX_CHARS } from "./notifier.js";

const permission = (state: "pending" | "allowed" = "pending"): Extract<Activity, { kind: "permission" }> => ({
  id: "req-r1",
  ts: NOW,
  kind: "permission",
  requestId: "r1",
  tool: "Bash",
  title: "Run npm test",
  summary: "in /work",
  cwd: "/work",
  destructive: false,
  state,
});

const question: Extract<Activity, { kind: "question" }> = { id: "req-q1", ts: NOW, kind: "question", requestId: "q1", text: "Tea or coffee?", options: ["Tea", "Coffee"], state: "pending" };
describe("requests that need an answer", () => {
  it("pushes a pending permission request with category, title, body and data", async () => {
    const { bus, sandbox, devices } = await setup();
    register(devices, TOKEN_A, ALL);
    bus.publish({ type: "activity", sessionId: "s1", activity: permission() });
    await waitUntil(() => sandbox.requests.length === 1);
    const body = payload(sandbox);
    expect(sandbox.requests[0]?.path).toBe(`/3/device/${TOKEN_A}`);
    expect(body.aps).toMatchObject({
      alert: { title: "Title of s1", body: "Bash: in /work" },
      category: "PERMISSION",
      "thread-id": "s1",
      "interruption-level": "time-sensitive",
    });
    expect(body).toMatchObject({ sessionId: "s1", requestId: "r1", machine: "mac-mini" });
  });

  it("uses the title alone when a permission request has no summary", async () => {
    const { bus, sandbox, devices } = await setup();
    register(devices, TOKEN_A, ALL);
    bus.publish({ type: "activity", sessionId: "s1", activity: { ...permission(), summary: "" } });
    await waitUntil(() => sandbox.requests.length === 1);
    expect((payload(sandbox).aps["alert"] as { body: string }).body).toBe("Run npm test");
  });

  it("pushes a pending question with the question text", async () => {
    const { bus, sandbox, devices } = await setup();
    register(devices, TOKEN_A, ALL);
    bus.publish({ type: "activity", sessionId: "s1", activity: question });
    await waitUntil(() => sandbox.requests.length === 1);
    expect(payload(sandbox).aps).toMatchObject({ alert: { body: "Tea or coffee?" }, category: "QUESTION" });
    expect(payload(sandbox)["requestId"]).toBe("q1");
  });

  it("says what Fardesk's own cold question is about, and keeps Claude Code's dialogs as before (#237)", async () => {
    const { bus, sandbox, devices } = await setup();
    register(devices, TOKEN_A, ALL);
    const dialog = (requestId: string, payloadOf: Record<string, unknown>): Activity => ({ id: `req-${requestId}`, ts: NOW, kind: "dialog", requestId, dialogKind: "cold_resume_quota", payload: payloadOf, choices: ["resume"], state: "pending" });
    bus.publish({ type: "activity", sessionId: "s1", activity: dialog("d1", { askedBy: "fardesk", contextTokens: 150_000 }) });
    await waitUntil(() => sandbox.requests.length === 1);
    expect(payload(sandbox).aps).toMatchObject({ alert: { body: COLD_WAIT_BODY }, category: "QUESTION" });
    bus.publish({ type: "activity", sessionId: "s2", activity: dialog("d2", { contextTokens: 150_000 }) });
    await waitUntil(() => sandbox.requests.length === 2);
    expect(payload(sandbox, 1).aps).toMatchObject({ alert: { body: "Claude Code needs your decision" } });
  });

  it("does not push for resolved requests, other activities or other events", async () => {
    const { bus, sandbox, devices } = await setup();
    register(devices, TOKEN_A, ALL);
    bus.publish({ type: "activity", sessionId: "s1", activity: permission("allowed") });
    bus.publish({ type: "activity", sessionId: "s1", activity: { id: "u", ts: NOW, kind: "user", text: "hi" } });
    bus.publish({ type: "ping", ts: NOW });
    await sleep(150);
    expect(sandbox.requests).toHaveLength(0);
  });
});

describe("who gets a push", () => {
  it("sends only to devices that want the type, each to its own environment", async () => {
    const { bus, sandbox, production, devices } = await setup();
    register(devices, TOKEN_A, ["permission"], "sandbox");
    register(devices, TOKEN_B, ["permission", "done"], "production");
    register(devices, "cc".repeat(32), ["done"], "sandbox");
    bus.publish({ type: "activity", sessionId: "s1", activity: permission() });
    await waitUntil(() => sandbox.requests.length === 1 && production.requests.length === 1);
    await sleep(100);
    expect(sandbox.requests).toHaveLength(1);
    expect(production.requests[0]?.path).toBe(`/3/device/${TOKEN_B}`);
  });

  it("sends nothing for muted sessions, disabled types, or without an APNs client", async () => {
    const muted = await setup();
    register(muted.devices, TOKEN_A, ALL);
    muted.muted.add("s1");
    muted.bus.publish({ type: "activity", sessionId: "s1", activity: permission() });
    const disabled = await setup({ enabled: ["done"] });
    register(disabled.devices, TOKEN_A, ALL);
    disabled.bus.publish({ type: "activity", sessionId: "s1", activity: permission() });
    const none = await setup({ withApns: false });
    register(none.devices, TOKEN_A, ALL);
    none.bus.publish({ type: "activity", sessionId: "s1", activity: permission() });
    none.notifier.done({ sessionId: "s1", lastAssistantMessage: "x" });
    await sleep(150);
    expect([muted.sandbox, disabled.sandbox, none.sandbox].map((server) => server.requests.length)).toEqual([0, 0, 0]);
  });

  it("stops pushing after close", async () => {
    const { bus, sandbox, devices, notifier } = await setup();
    register(devices, TOKEN_A, ALL);
    notifier.close();
    bus.publish({ type: "activity", sessionId: "s1", activity: permission() });
    await sleep(150);
    expect(sandbox.requests).toHaveLength(0);
  });
});

describe("push content generic", () => {
  it("puts no session title, summary or assistant text into the APNs payload", async () => {
    const { bus, sandbox, devices, notifier } = await setup({ content: "generic" });
    register(devices, TOKEN_A, ALL);
    bus.publish({ type: "activity", sessionId: "s1", activity: permission() });
    notifier.done({ sessionId: "s1", lastAssistantMessage: "secret plan: rotate the keys" });
    bus.publish({ type: "session", session: session("working", "s2", "Very private summary") });
    bus.publish({ type: "session", session: session("ended", "s2", "Very private summary") });
    await waitUntil(() => sandbox.requests.length === 3);
    const bodies = [0, 1, 2].map((index) => sandbox.requests[index]?.body ?? "");
    for (const text of bodies) {
      for (const secret of ["Title of", "npm test", "secret plan", "Very private", "/work"]) expect(text).not.toContain(secret);
    }
    const alerts = [0, 1, 2].map((index) => payload(sandbox, index).aps["alert"]);
    expect(alerts).toContainEqual({ title: "Fardesk", body: "A session on mac-mini needs you" });
    expect(alerts).toContainEqual({ title: "Fardesk", body: "A session on mac-mini is done" });
    expect(alerts).toContainEqual({ title: "Fardesk", body: "A session on mac-mini has ended" });
  });
});

describe("a renamed machine (#149)", () => {
  it("says the display name in the generic text and keeps the configured name in data.machine", async () => {
    const { bus, sandbox, devices } = await setup({ content: "generic", displayName: "Office Mac" });
    register(devices, TOKEN_A, ALL);
    bus.publish({ type: "activity", sessionId: "s1", activity: permission() });
    await waitUntil(() => sandbox.requests.length === 1);
    expect(payload(sandbox).aps["alert"]).toEqual({ title: "Fardesk", body: "A session on Office Mac needs you" });
    expect(payload(sandbox)["machine"]).toBe("mac-mini");
  });
});

describe("a notice about another machine's chat (#261)", () => {
  it("shows its words as written also in generic mode and opens the chat on that machine", async () => {
    const { sandbox, devices, notifier } = await setup({ content: "generic" });
    register(devices, TOKEN_A, ALL);
    expect(await notifier.notice({ machine: "Laptop", sessionId: "s9", title: "Message not sent", body: "A message the hub kept for Laptop was not taken there." })).toBe(1);
    expect(payload(sandbox).aps["alert"]).toEqual({ title: "Message not sent", body: "A message the hub kept for Laptop was not taken there." });
    expect(payload(sandbox)["machine"]).toBe("Laptop");
    expect(payload(sandbox)["sessionId"]).toBe("s9");
  });
});

describe("hand-off to the terminal (#87)", () => {
  it("pushes one TERMINAL notification per hand-off, without an approval request", async () => {
    const { sandbox, devices, notifier } = await setup();
    register(devices, TOKEN_A, ALL);
    notifier.handOff("s1", permission());
    await waitUntil(() => sandbox.requests.length === 1);
    expect(payload(sandbox).aps).toMatchObject({
      alert: { title: "Title of s1", body: "Still waiting at the computer: Bash: in /work" },
      category: "TERMINAL",
      "interruption-level": "time-sensitive",
    });
    expect(payload(sandbox)["requestId"]).toBeUndefined();
    await sleep(100);
    expect(sandbox.requests).toHaveLength(1);
  });

  it("names the question in the hand-off push, cut to a sane length, and keeps generic mode generic", async () => {
    const { sandbox, devices, notifier } = await setup();
    register(devices, TOKEN_A, ALL);
    notifier.handOff("s1", question);
    notifier.handOff("s2", { ...question, text: "Which one? ".repeat(60) });
    await waitUntil(() => sandbox.requests.length === 2);
    const bodies = [0, 1].map((index) => (payload(sandbox, index).aps["alert"] as { body: string }).body).sort();
    expect(bodies).toContain("Still waiting at the computer: Tea or coffee?");
    const long = bodies.find((body) => body.includes("Which one?")) ?? "";
    expect(long.length).toBeLessThanOrEqual("Still waiting at the computer: ".length + REQUEST_BODY_MAX_CHARS);
    expect(long.endsWith("...")).toBe(true);
    const generic = await setup({ content: "generic" });
    register(generic.devices, TOKEN_A, ALL);
    generic.notifier.handOff("s1", question);
    await waitUntil(() => generic.sandbox.requests.length === 1);
    expect(generic.sandbox.requests[0]?.body).not.toContain("Tea or coffee");
    expect(payload(generic.sandbox).aps["alert"]).toEqual({ title: "Fardesk", body: "A session on mac-mini needs you" });
  });

  it("replaces the delivered request notification on the device (same collapse id), so no stale Allow/Deny stays", async () => {
    const { bus, sandbox, devices, notifier } = await setup();
    register(devices, TOKEN_A, ALL);
    bus.publish({ type: "activity", sessionId: "s1", activity: permission() });
    await waitUntil(() => sandbox.requests.length === 1);
    notifier.handOff("s1", permission());
    await waitUntil(() => sandbox.requests.length === 2);
    const [request, handOff] = sandbox.requests.map((recorded) => recorded.headers["apns-collapse-id"]);
    expect(request).toBe("s1:PERMISSION");
    expect(handOff).toBe(request);
    bus.publish({ type: "activity", sessionId: "s1", activity: question });
    notifier.handOff("s1", question);
    await waitUntil(() => sandbox.requests.length === 4);
    expect(sandbox.requests.slice(2).map((recorded) => recorded.headers["apns-collapse-id"])).toEqual(["s1:QUESTION", "s1:QUESTION"]);
  });

  it("pushes nothing when the request no longer waits at the computer", async () => {
    const { sandbox, devices, notifier, state, logs } = await setup();
    register(devices, TOKEN_A, ALL);
    state.settled.add("r1");
    notifier.handOff("s1", permission());
    await sleep(150);
    expect(sandbox.requests).toHaveLength(0);
    expect(logs.join("\n")).toContain("nothing waits");
  });

  it("says only that a session needs you in generic mode, and respects mute and pause", async () => {
    const generic = await setup({ content: "generic" });
    register(generic.devices, TOKEN_A, ALL);
    generic.notifier.handOff("s1", permission());
    await waitUntil(() => generic.sandbox.requests.length === 1);
    expect(payload(generic.sandbox).aps["alert"]).toEqual({ title: "Fardesk", body: "A session on mac-mini needs you" });
    const quiet = await setup();
    register(quiet.devices, TOKEN_A, ALL);
    quiet.muted.add("s1");
    quiet.notifier.handOff("s1", permission());
    quiet.state.paused = true;
    quiet.notifier.handOff("s2", permission());
    await sleep(150);
    expect(quiet.sandbox.requests).toHaveLength(0);
  });
});

describe("withdrawing a request push once it is handled", () => {
  it("sends a passive notice with the request's collapse id, its request id and kind resolved", async () => {
    const { bus, sandbox, devices } = await setup();
    register(devices, TOKEN_A, ALL);
    bus.publish({ type: "activity", sessionId: "s1", activity: permission() });
    await waitUntil(() => sandbox.requests.length === 1);
    bus.publish({ type: "activity", sessionId: "s1", activity: permission("allowed") });
    await waitUntil(() => sandbox.requests.length === 2);
    const [request, notice] = sandbox.requests;
    expect(notice?.headers["apns-collapse-id"]).toBe(request?.headers["apns-collapse-id"]);
    expect(notice?.headers["apns-priority"]).toBe("5");
    expect(payload(sandbox, 1)).toMatchObject({
      aps: { alert: { title: "Answered", body: "Title of s1" }, category: "RESOLVED", "interruption-level": "passive" },
      kind: "resolved",
      requestId: "r1",
      sessionId: "s1",
    });
    expect(payload(sandbox, 1).aps).not.toHaveProperty("sound");
  });

  it("withdraws a question too, and a request that was handed off to the terminal and then finished there", async () => {
    const { bus, sandbox, devices } = await setup();
    register(devices, TOKEN_A, ALL);
    bus.publish({ type: "activity", sessionId: "s1", activity: question });
    bus.publish({ type: "activity", sessionId: "s1", activity: { ...question, state: "terminal" } });
    await waitUntil(() => sandbox.requests.length === 1);
    await sleep(100);
    expect(sandbox.requests).toHaveLength(1);
    bus.publish({ type: "activity", sessionId: "s1", activity: { ...question, state: "expired" } });
    await waitUntil(() => sandbox.requests.length === 2);
    expect(sandbox.requests[1]?.headers["apns-collapse-id"]).toBe("s1:QUESTION");
    expect(payload(sandbox, 1)["kind"]).toBe("resolved");
  });

  it("withdraws the push of a session that was muted or paused after the push went out (#112: mute and pause do not stop it)", async () => {
    const { bus, sandbox, devices, muted, state } = await setup();
    register(devices, TOKEN_A, ALL);
    bus.publish({ type: "activity", sessionId: "s1", activity: permission() });
    bus.publish({ type: "activity", sessionId: "s2", activity: { ...question } });
    await waitUntil(() => sandbox.requests.length === 2);
    muted.add("s1");
    state.paused = true;
    bus.publish({ type: "activity", sessionId: "s1", activity: permission("allowed") });
    bus.publish({ type: "activity", sessionId: "s2", activity: { ...question, state: "answered" } });
    await waitUntil(() => sandbox.requests.length === 4);
    expect(sandbox.requests.slice(2).map((request) => request.headers["apns-collapse-id"]).sort()).toEqual(["s1:PERMISSION", "s2:QUESTION"]);
    expect(payload(sandbox, 2)["kind"]).toBe("resolved");
    expect(payload(sandbox, 3)["kind"]).toBe("resolved");
  });

  it("sends the withdrawal once, only for a request that had a push, and keeps generic mode generic", async () => {
    const { bus, sandbox, devices, muted } = await setup({ content: "generic" });
    register(devices, TOKEN_A, ALL);
    muted.add("s-muted");
    bus.publish({ type: "activity", sessionId: "s-muted", activity: permission() });
    bus.publish({ type: "activity", sessionId: "s-muted", activity: permission("allowed") });
    bus.publish({ type: "activity", sessionId: "s1", activity: question });
    await waitUntil(() => sandbox.requests.length === 1);
    bus.publish({ type: "activity", sessionId: "s1", activity: { ...question, state: "answered" } });
    bus.publish({ type: "activity", sessionId: "s1", activity: { ...question, state: "answered" } });
    await waitUntil(() => sandbox.requests.length === 2);
    await sleep(100);
    expect(sandbox.requests).toHaveLength(2);
    expect(payload(sandbox, 1).aps["alert"]).toEqual({ title: "Fardesk", body: "A request was handled" });
  });
});

describe("done", () => {
  it("pushes the trimmed last assistant message", async () => {
    const { sandbox, devices, notifier } = await setup();
    register(devices, TOKEN_A, ALL);
    notifier.done({ sessionId: "s1", lastAssistantMessage: `  ${"word ".repeat(100)}  ` });
    await waitUntil(() => sandbox.requests.length === 1);
    const alert = payload(sandbox).aps["alert"] as { body: string };
    expect(alert.body.length).toBeLessThanOrEqual(DONE_BODY_MAX_CHARS);
    expect(alert.body.endsWith("...")).toBe(true);
    expect(payload(sandbox).aps["category"]).toBe("DONE");
    expect(payload(sandbox)["requestId"]).toBeUndefined();
  });

  it("falls back to the session summary, then to a fixed text", async () => {
    const { sandbox, devices, notifier } = await setup();
    register(devices, TOKEN_A, ALL);
    notifier.done({ sessionId: "s1", lastAssistantMessage: null });
    notifier.done({ sessionId: "s-quiet", lastAssistantMessage: "   " });
    await waitUntil(() => sandbox.requests.length === 2);
    const bodies = [0, 1].map((index) => (payload(sandbox, index).aps["alert"] as { body: string }).body).sort();
    expect(bodies).toEqual(["Finished", "Session summary"]);
  });
});

describe("ended", () => {
  it("pushes when a known session changes to ended, once, and not for sessions first seen as ended", async () => {
    const { bus, sandbox, devices } = await setup();
    register(devices, TOKEN_A, ALL);
    bus.publish({ type: "session", session: session("ended", "old") });
    bus.publish({ type: "session", session: session("working") });
    bus.publish({ type: "session", session: session("ended") });
    bus.publish({ type: "session", session: session("ended") });
    await waitUntil(() => sandbox.requests.length === 1);
    await sleep(100);
    expect(sandbox.requests).toHaveLength(1);
    expect(payload(sandbox).aps).toMatchObject({ alert: { body: "All fine" }, category: "ENDED", "thread-id": "s1" });
  });

  it("uses a fixed body when the ended session has no summary", async () => {
    const { bus, sandbox, devices } = await setup();
    register(devices, TOKEN_A, ALL);
    bus.publish({ type: "session", session: session("idle", "s2", "") });
    bus.publish({ type: "session", session: session("ended", "s2", "") });
    await waitUntil(() => sandbox.requests.length === 1);
    expect((payload(sandbox).aps["alert"] as { body: string }).body).toBe("Session ended");
  });
});

describe("send errors", () => {
  it("removes a device whose token APNs says is dead", async () => {
    const { bus, sandbox, devices } = await setup();
    register(devices, TOKEN_A, ALL);
    sandbox.script.push({ status: 410, body: JSON.stringify({ reason: "Unregistered" }) });
    bus.publish({ type: "activity", sessionId: "s1", activity: permission() });
    await waitUntil(() => devices.list().length === 0);
  });

  it("logs other errors, keeps the device and never throws", async () => {
    const { bus, sandbox, devices, logs } = await setup();
    register(devices, TOKEN_A, ALL);
    sandbox.script.push({ status: 500, body: JSON.stringify({ reason: "InternalServerError" }) });
    bus.publish({ type: "activity", sessionId: "s1", activity: permission() });
    await waitUntil(() => logs.some((line) => line.includes("push_failed")));
    expect(devices.list()).toHaveLength(1);
  });
});

describe("pause, quiet period and logging", () => {
  it("never pushes for a session this daemon does not know (a test run's own Claude home), and logs why", async () => {
    const { sandbox, devices, notifier, logs, state } = await setup();
    register(devices, TOKEN_A, ALL);
    state.unknown.add("s-foreign");
    notifier.done({ sessionId: "s-foreign", lastAssistantMessage: "from a test run" });
    notifier.done({ sessionId: "s1", lastAssistantMessage: "real work" });
    await waitUntil(() => sandbox.requests.length === 1);
    await sleep(100);
    expect(sandbox.requests).toHaveLength(1);
    expect(logs.some((line) => line.includes("push_skipped") && line.includes("unknown session") && line.includes("s-foreign"))).toBe(true);
  });

  it("sends nothing while paused, logs push_skipped, and pushes again after resume", async () => {
    const { bus, sandbox, devices, logs, state } = await setup();
    register(devices, TOKEN_A, ALL);
    state.paused = true;
    bus.publish({ type: "activity", sessionId: "s1", activity: permission() });
    await sleep(150);
    expect(sandbox.requests).toHaveLength(0);
    expect(logs.some((line) => line.includes("push_skipped") && line.includes("paused"))).toBe(true);
    state.paused = false;
    bus.publish({ type: "activity", sessionId: "s1", activity: permission() });
    await waitUntil(() => sandbox.requests.length === 1);
  });

  it("sends only the last Stop of a burst, after the quiet period", async () => {
    const { sandbox, devices, notifier } = await setup({ doneDelayMs: 150 });
    register(devices, TOKEN_A, ALL);
    for (const text of ["one", "two", "three"]) {
      notifier.done({ sessionId: "s1", lastAssistantMessage: text });
      await sleep(40);
    }
    expect(sandbox.requests).toHaveLength(0);
    await waitUntil(() => sandbox.requests.length === 1);
    await sleep(250);
    expect(sandbox.requests).toHaveLength(1);
    expect((payload(sandbox).aps["alert"] as { body: string }).body).toBe("three");
  });

  it("drops a done push when the session is working again", async () => {
    const { sandbox, devices, notifier, logs, state } = await setup({ doneDelayMs: 60 });
    register(devices, TOKEN_A, ALL);
    notifier.done({ sessionId: "s1", lastAssistantMessage: "x" });
    state.working.add("s1");
    await waitUntil(() => logs.some((line) => line.includes("working again")));
    await sleep(100);
    expect(sandbox.requests).toHaveLength(0);
  });

  it("holds done while background jobs still run and sends it when the last one finished (#111)", async () => {
    const { bus, sandbox, devices, notifier, state } = await setup({ doneDelayMs: 40 });
    register(devices, TOKEN_A, ALL);
    state.background.set("s1", 2);
    notifier.done({ sessionId: "s1", lastAssistantMessage: "built it" });
    await sleep(120);
    expect(sandbox.requests).toHaveLength(0);
    bus.publish({ type: "session", session: { ...session("idle"), background: 1 } });
    await sleep(40);
    expect(sandbox.requests).toHaveLength(0);
    bus.publish({ type: "session", session: { ...session("idle"), background: 0 } });
    await waitUntil(() => sandbox.requests.length === 1);
    expect((payload(sandbox).aps["alert"] as { body: string }).body).toBe("built it");
  });

  it("drops a held done when the session works again before its jobs finished", async () => {
    const { bus, sandbox, devices, notifier, state, logs } = await setup({ doneDelayMs: 40 });
    register(devices, TOKEN_A, ALL);
    state.background.set("s1", 1);
    notifier.done({ sessionId: "s1", lastAssistantMessage: "x" });
    await sleep(100);
    bus.publish({ type: "session", session: { ...session("working"), background: 1 } });
    bus.publish({ type: "session", session: { ...session("idle"), background: 0 } });
    await sleep(60);
    expect(sandbox.requests).toHaveLength(0);
    expect(logs.some((line) => line.includes("working again"))).toBe(true);
  });

  it("clears pending done timers on close", async () => {
    const { sandbox, devices, notifier } = await setup({ doneDelayMs: 80 });
    register(devices, TOKEN_A, ALL);
    notifier.done({ sessionId: "s1", lastAssistantMessage: "x" });
    notifier.close();
    await sleep(200);
    expect(sandbox.requests).toHaveLength(0);
  });

  it("says in the ended push that the session stopped in the middle of work", async () => {
    const { bus, sandbox, devices } = await setup();
    register(devices, TOKEN_A, ALL);
    bus.publish({ type: "session", session: session("working") });
    bus.publish({ type: "session", session: { ...session("ended", "s1", "Running the build"), endedWhile: "working" } });
    await waitUntil(() => sandbox.requests.length === 1);
    expect(payload(sandbox).aps).toMatchObject({ alert: { body: "Stopped while working: Running the build" }, category: "ENDED" });
  });

  it("logs push_sent with the number of devices that accepted it", async () => {
    const { bus, sandbox, devices, logs } = await setup();
    register(devices, TOKEN_A, ALL);
    register(devices, TOKEN_B, ALL);
    bus.publish({ type: "activity", sessionId: "s1", activity: permission() });
    await waitUntil(() => logs.some((line) => line.includes("push_sent")));
    expect(sandbox.requests).toHaveLength(2);
    const line = logs.find((entry) => entry.includes("push_sent")) ?? "";
    expect(line).toContain('"devices":2');
    expect(line).toContain('"sessionId":"s1"');
  });

  it("waits 8 s of quiet before the done push by default", () => {
    expect(DEFAULT_DONE_DELAY_MS).toBe(8000);
  });
});
