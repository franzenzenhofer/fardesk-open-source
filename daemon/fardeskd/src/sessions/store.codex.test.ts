import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { codexLine, createCodexHome } from "../../test/support/codexHome.js";
import { LIVE_ID, quietStoreDeps, storeRig } from "../../test/support/storeDeps.js";
import { createLogger } from "../core/log.js";
import type { StreamEvent } from "../contract/schema.js";
import { createSessionStore } from "./store.js";
import type { SessionStore, StoreDeps } from "./store.js";

const { tracker, open } = storeRig();
const T = (second: number): string => `2026-11-24T09:59:${String(second).padStart(2, "0")}.000Z`;
const CODEX_ID = "019e0000-0000-7000-8000-000000000001";
const RUNNING = [codexLine.meta(CODEX_ID, "/work/codex-project", T(1)), codexLine.context("gpt-x", T(1)), codexLine.started("t1", T(2)), codexLine.item({ type: "UserMessage", content: [{ text: "go" }] }, T(3))];

type Rig = { store: SessionStore; events: StreamEvent[]; codex: ReturnType<typeof createCodexHome>; deps: StoreDeps; errors: string[] };

function rig(overrides: Partial<StoreDeps> = {}): Rig {
  const claude = tracker.newHome();
  claude.addTranscript({ fixture: "01-simple-session", sessionId: LIVE_ID });
  claude.addRegistry({ fixture: "idle", sessionId: LIVE_ID });
  const codex = createCodexHome();
  const errors: string[] = [];
  const deps = quietStoreDeps(claude.dir, { codexHomes: [{ path: codex.dir, name: "codex-test" }], log: createLogger((line) => errors.push(line), () => new Date()), ...overrides });
  const store = createSessionStore(deps);
  open.push(store);
  const events: StreamEvent[] = [];
  deps.bus.subscribe((event) => events.push(event));
  return { store, events, codex, deps, errors };
}

describe("codex chats in the session store", () => {
  it("lists a Claude and a Codex session side by side, each with its agent and home", () => {
    const { store, codex } = rig();
    codex.addThread({ id: CODEX_ID, rollout: RUNNING, title: "Codex task", cwd: "/work/codex-project", updatedAtMs: Date.now() - 3_600_000, locked: false });
    store.refresh();
    const sessions = store.list();
    expect(sessions.map((session) => [session.agent, session.home]).toSorted()).toEqual([["claude", expect.any(String)], ["codex", "codex-test"]]);
    expect(store.list().find((session) => session.agent === "codex")).toMatchObject({ id: CODEX_ID, title: "Codex task", status: "ended", cwd: "/work/codex-project", replyMode: "resume" });
    expect(store.recentFolders().folders.map((folder) => folder.path)).toContain("/work/codex-project");
  });

  it("answers find, get, activities and lines for a Codex chat, and not_found for an unknown id", () => {
    const { store, codex } = rig();
    codex.addThread({ id: CODEX_ID, rollout: RUNNING, updatedAtMs: Date.now() - 3_600_000 });
    store.refresh();
    const record = store.get(CODEX_ID);
    expect(record).toMatchObject({ transcriptPath: codex.rolloutPath(CODEX_ID), process: null, permissionMode: null, home: null });
    expect(store.find(CODEX_ID)?.summary.agent).toBe("codex");
    expect(store.activities(CODEX_ID).map((row) => row.kind)).toEqual(["user"]);
    expect(store.lines(CODEX_ID)).toEqual([]);
    expect(store.find("nope")).toBeUndefined();
    expect(() => store.get("nope")).toThrow("no session nope");
    expect(store.lines(LIVE_ID).length).toBeGreaterThan(0);
  });

  it("shows a running chat as working and publishes what it appends, but nothing for what it held at the start", () => {
    const { store, events, codex } = rig();
    codex.addThread({ id: CODEX_ID, rollout: RUNNING, locked: true, updatedAtMs: Date.now() });
    store.refresh();
    expect(store.find(CODEX_ID)?.summary).toMatchObject({ status: "working", model: "gpt-x" });
    expect(events.filter((event) => event.type === "activity")).toEqual([]);
    expect(events.filter((event) => event.type === "session" && event.session.id === CODEX_ID)).toHaveLength(1);
    codex.append(CODEX_ID, [codexLine.item({ type: "AgentMessage", content: [{ text: "Done with the first part." }] }, T(5)), codexLine.complete("t1", T(6))]);
    store.poll();
    const activities = events.filter((event) => event.type === "activity");
    expect(activities).toHaveLength(1);
    expect(activities[0]).toMatchObject({ sessionId: CODEX_ID, activity: { kind: "assistant", text: "Done with the first part." } });
    expect(store.find(CODEX_ID)?.summary).toMatchObject({ status: "idle", summary: "Done with the first part." });
    store.poll();
    expect(events.filter((event) => event.type === "activity")).toHaveLength(1);
  });

  it("does not announce the whole history of a chat that starts running later", () => {
    const { store, events, codex } = rig();
    codex.addThread({ id: CODEX_ID, rollout: RUNNING, updatedAtMs: Date.now() - 3_600_000 });
    store.refresh();
    codex.lock(CODEX_ID);
    store.refresh();
    expect(store.find(CODEX_ID)?.summary.status).toBe("working");
    expect(events.filter((event) => event.type === "activity")).toEqual([]);
    codex.unlock(CODEX_ID);
    store.refresh();
    expect(store.find(CODEX_ID)?.summary.status).toBe("ended");
  });

  it("drops a chat that left the index and keeps listing everything when the Codex home cannot be read", () => {
    const { store, codex, errors } = rig();
    codex.addThread({ id: CODEX_ID, rollout: RUNNING, updatedAtMs: Date.now() - 3_600_000 });
    store.refresh();
    writeFileSync(`${codex.dir}/state_5.sqlite`, "not a database");
    store.refresh();
    expect(errors.some((line) => line.includes("codex_refresh_failed"))).toBe(true);
    expect(store.list().map((session) => session.agent).toSorted()).toEqual(["claude", "codex"]);
  });

  it("drops a chat that left the thread index and lists no chat without a folder", () => {
    const { store, codex } = rig();
    codex.addThread({ id: CODEX_ID, updatedAtMs: Date.now() - 3_600_000 });
    codex.addThread({ id: "no-folder", cwd: "", updatedAtMs: Date.now() - 3_600_000 });
    store.refresh();
    expect(store.list().filter((session) => session.agent === "codex").map((session) => session.id)).toEqual([CODEX_ID]);
    expect(store.find("no-folder")).toBeUndefined();
    codex.removeThread(CODEX_ID);
    store.refresh();
    expect(store.list().some((session) => session.agent === "codex")).toBe(false);
  });

  it("publishes a changed label on recompute and gives Codex chats an automatic colour slot", () => {
    const assigned: string[][] = [];
    let name: string | null = null;
    const { store, events, codex } = rig({
      labelOf: () => ({ name, color: null, pinned: false, image: null }),
      autoColors: { get: () => "blue", assign: (_sessions, known) => { assigned.push([...known]); } },
    });
    codex.addThread({ id: CODEX_ID, rollout: RUNNING, updatedAtMs: Date.now() - 3_600_000 });
    store.refresh();
    expect(assigned.at(-1)).toContain(CODEX_ID);
    expect(store.find(CODEX_ID)?.summary.autoColor).toBe("blue");
    name = "My name";
    store.recompute(CODEX_ID);
    expect(store.find(CODEX_ID)?.summary.label.name).toBe("My name");
    expect(events.filter((event) => event.type === "session" && event.session.id === CODEX_ID).length).toBeGreaterThanOrEqual(2);
    store.recompute("nope");
  });

  it("lists no Codex chat when the store has no Codex homes", () => {
    const claude = tracker.newHome();
    const store = createSessionStore(quietStoreDeps(claude.dir));
    open.push(store);
    expect(store.list().every((session) => session.agent === "claude")).toBe(true);
    expect(store.find(CODEX_ID)).toBeUndefined();
  });
});
