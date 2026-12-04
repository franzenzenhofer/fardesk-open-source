// The store-level rules that keep a stuck session visible: a working session that stopped moving is reported as
// stalled, and a registry that still says "waiting" right after the phone answered is not a wait at the computer.
import { afterEach, describe, expect, it } from "vitest";
import { createClaudeHome } from "../../test/support/claudeHome.js";
import { quietStoreDeps } from "../../test/support/storeDeps.js";
import { createSessionStore } from "./store.js";
import type { PendingKind, SessionStore, StoreDeps } from "./store.js";

const SESSION = "15151515-1515-4151-8151-151515151515";
const POLL_MS = 1000;
const STALL = { afterMs: 600_000, toolAfterMs: 3_600_000 };
const disposers: (() => void)[] = [];

afterEach(() => {
  for (const dispose of disposers.splice(0).reverse()) dispose();
});

type Rig = { store: SessionStore; clock: { now: number }; state: { pending: PendingKind | null; atTerminal: boolean }; setStatus: (status: string) => void };

function rig(status: string, overrides: Partial<StoreDeps> = {}): Rig {
  const home = createClaudeHome();
  disposers.push(() => { home.dispose(); });
  const { pid } = home.addRegistry({ fixture: "busy", sessionId: SESSION, overrides: { status } });
  const setStatus = (next: string): void => { home.addRegistry({ fixture: "busy", sessionId: SESSION, pid, overrides: { status: next } }); };
  const clock = { now: Date.now() };
  const state: Rig["state"] = { pending: null, atTerminal: false };
  const store = createSessionStore(quietStoreDeps(home.dir, {
    registryPollMs: POLL_MS,
    now: () => clock.now,
    pendingKind: () => state.pending,
    waitsAtTerminal: () => state.atTerminal,
    ...overrides,
  }));
  disposers.push(() => { store.close(); });
  return { store, clock, state, setStatus };
}

describe("a poll on demand", () => {
  it("flips a status the moment poll() is called, without waiting for the timer tick", () => {
    const { store, setStatus } = rig("idle", { registryPollMs: 60_000 });
    expect(store.get(SESSION).summary.status).toBe("idle");
    setStatus("busy");
    expect(store.get(SESSION).summary.status).toBe("idle");
    store.poll();
    expect(store.get(SESSION).summary.status).toBe("working");
  });
});

describe("a working session that stopped moving", () => {
  it("is stalled once it has not moved for the limit, counted from when this daemon first saw it working (#236)", () => {
    const { store, clock } = rig("busy", { stall: STALL });
    const firstSeen = clock.now;
    expect(Date.parse(store.get(SESSION).summary.updatedAt)).toBeLessThan(firstSeen - STALL.afterMs);
    expect(store.get(SESSION).summary.stalledSince).toBeUndefined();
    clock.now = firstSeen + STALL.afterMs - 1;
    store.refresh();
    expect(store.get(SESSION).summary.stalledSince).toBeUndefined();
    clock.now = firstSeen + STALL.afterMs;
    store.refresh();
    expect(store.get(SESSION).summary).toMatchObject({ status: "working", stalledSince: new Date(firstSeen).toISOString() });
  });

  it("#236: a chat it runs itself, resumed days after its last line, is not stalled until its new turn has not moved for the limit", () => {
    const home = createClaudeHome();
    disposers.push(() => { home.dispose(); });
    const { sessionId, path } = home.addTranscript({ fixture: "01b-minimal-session" });
    const clock = { now: Date.now() };
    home.setMtime(path, new Date(clock.now - 3 * 24 * 3_600_000));
    const owned = { busy: false };
    const store = createSessionStore(quietStoreDeps(home.dir, { stall: STALL, now: () => clock.now, isOwned: () => true, isBusy: () => owned.busy }));
    disposers.push(() => { store.close(); });
    expect(store.get(sessionId).summary.status).toBe("idle");
    owned.busy = true;
    clock.now += 500;
    const resumedAt = clock.now;
    store.refresh();
    expect(store.get(sessionId).summary.status).toBe("working");
    expect(store.get(sessionId).summary.stalledSince).toBeUndefined();
    clock.now = resumedAt + STALL.afterMs - 1;
    store.refresh();
    expect(store.get(sessionId).summary.stalledSince).toBeUndefined();
    clock.now = resumedAt + STALL.afterMs;
    store.refresh();
    expect(store.get(sessionId).summary).toMatchObject({ status: "working", stalledSince: new Date(resumedAt).toISOString() });
    owned.busy = false;
    store.refresh();
    expect(store.get(sessionId).summary.stalledSince).toBeUndefined();
  });

  it("is never stalled when the daemon has no stall limits", () => {
    const { store, clock } = rig("busy");
    clock.now += 10 * STALL.toolAfterMs;
    store.refresh();
    expect(store.get(SESSION).summary.stalledSince).toBeUndefined();
  });
});

describe("a session whose process goes away", () => {
  it("says that it was working when it ended in the middle of work", async () => {
    const home = createClaudeHome();
    disposers.push(() => { home.dispose(); });
    const { sessionId } = home.addTranscript({ fixture: "01b-minimal-session" });
    const { pid } = home.addRegistry({ fixture: "busy", sessionId });
    const store = createSessionStore(quietStoreDeps(home.dir));
    disposers.push(() => { store.close(); });
    expect(store.get(sessionId).summary.status).toBe("working");
    await home.killLive(pid);
    home.removeRegistry(pid);
    store.refresh();
    expect(store.get(sessionId).summary).toMatchObject({ status: "ended", endedWhile: "working" });
  });

  it("carries no mark when it ended at rest", async () => {
    const home = createClaudeHome();
    disposers.push(() => { home.dispose(); });
    const { sessionId } = home.addTranscript({ fixture: "01b-minimal-session" });
    const { pid } = home.addRegistry({ fixture: "busy", sessionId, overrides: { status: "idle" } });
    const store = createSessionStore(quietStoreDeps(home.dir));
    disposers.push(() => { store.close(); });
    await home.killLive(pid);
    home.removeRegistry(pid);
    store.refresh();
    expect(store.get(sessionId).summary.status).toBe("ended");
    expect(store.get(sessionId).summary).not.toHaveProperty("endedWhile");
  });
});

describe("a registry that still says waiting after the phone answered", () => {
  it("is not a wait at the computer for the next polls, and is one when it stays", () => {
    const { store, clock, state } = rig("waiting");
    state.pending = "permission";
    store.refresh();
    expect(store.get(SESSION).summary.waitingFor).toBe("permission");
    state.pending = null;
    store.refresh();
    expect(store.get(SESSION).summary).toMatchObject({ status: "idle", waitingFor: null });
    clock.now += 3 * POLL_MS;
    store.refresh();
    expect(store.get(SESSION).summary).toMatchObject({ status: "waiting", waitingFor: "terminal" });
  });

  it("a registry-only wait (no request ever reached the daemon, e.g. after a restart) is a wait at the computer at once and ends with the registry", () => {
    const { store, setStatus } = rig("waiting");
    store.refresh();
    expect(store.get(SESSION).summary).toMatchObject({ status: "waiting", waitingFor: "terminal" });
    setStatus("idle");
    store.poll();
    expect(store.get(SESSION).summary).toMatchObject({ status: "idle", waitingFor: null });
  });

  it("a new request inside the grace after an answer is that request, not a wait at the computer", () => {
    const { store, clock, state } = rig("waiting");
    state.pending = "permission";
    store.refresh();
    state.pending = null;
    store.refresh();
    clock.now += POLL_MS;
    state.pending = "question";
    store.refresh();
    expect(store.get(SESSION).summary).toMatchObject({ status: "waiting", waitingFor: "question" });
  });

  it("is a wait at the computer at once when the request timed out and was handed to the terminal", () => {
    const { store, state } = rig("waiting");
    state.pending = "permission";
    store.refresh();
    state.pending = null;
    state.atTerminal = true;
    store.refresh();
    expect(store.get(SESSION).summary).toMatchObject({ status: "waiting", waitingFor: "terminal" });
  });
});
