import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { codexLine, createCodexHome } from "../../../test/support/codexHome.js";
import type { CodexTestHome } from "../../../test/support/codexHome.js";
import { createLogger } from "../../core/log.js";
import { STALE_LOCK_MS, createCodexSource } from "./codexSource.js";
import type { CodexSource } from "./codexSource.js";

const NOW = Date.UTC(2026, 10, 24, 10, 0, 0);
const quiet = createLogger(() => undefined, () => new Date(NOW));
const RECENT_MS = 180_000;
const T = (second: number): string => `2026-11-24T09:59:${String(second).padStart(2, "0")}.000Z`;

type Rig = { home: CodexTestHome; source: CodexSource; clock: { now: number } };

function rig(limit = 50, scanMs = 0): Rig {
  const home = createCodexHome();
  const clock = { now: NOW };
  const source = createCodexSource({ homes: () => [{ path: home.dir, name: "codex-test" }], limit, recentMs: RECENT_MS, scanMs, now: () => clock.now, log: quiet });
  return { home, source, clock };
}

const viewOf = (source: CodexSource, id: string): ReturnType<CodexSource["refresh"]>[number] | undefined => source.refresh().find((view) => view.id === id);
const turn = (open: boolean): string[] => [codexLine.meta("x", "/work/x", T(1)), codexLine.started("t1", T(2)), codexLine.item({ type: "UserMessage", content: [{ text: "go" }] }, T(3)), ...(open ? [] : [codexLine.complete("t1", T(4))])];

describe("codex source status", () => {
  it("is working while a turn is open and the file was written lately", () => {
    const { home, source } = rig();
    home.addThread({ id: "w", rollout: turn(true), updatedAtMs: NOW - 5000 });
    expect(viewOf(source, "w")).toMatchObject({ status: "working", home: "codex-test", facts: { turnOpen: true, cwd: "/work/x" } });
  });

  it("is idle while the thread is loaded and its turn is closed, ended after the lock goes", () => {
    const { home, source } = rig();
    home.addThread({ id: "i", rollout: turn(false), updatedAtMs: NOW - 60_000, locked: true });
    expect(viewOf(source, "i")?.status).toBe("idle");
    home.unlock("i");
    expect(viewOf(source, "i")?.status).toBe("ended");
  });

  it("is ended when the turn is closed without a lock, also right after it was written", () => {
    const { home, source } = rig();
    home.addThread({ id: "e", rollout: turn(false), updatedAtMs: NOW - 1000 });
    expect(viewOf(source, "e")?.status).toBe("ended");
  });

  it("is working while locked even when the file is old, and ended for an old open turn without a lock", () => {
    const { home, source } = rig();
    home.addThread({ id: "locked", rollout: turn(true), updatedAtMs: NOW - 3_600_000, locked: true });
    home.addThread({ id: "stuck", rollout: turn(true), updatedAtMs: NOW - 3_600_000 });
    expect(viewOf(source, "locked")?.status).toBe("working");
    const stuck = viewOf(source, "stuck");
    expect(stuck).toMatchObject({ status: "ended", facts: null });
  });

  it("treats a lock as left over from a crash once its chat wrote nothing for the stale window", () => {
    const { home, source } = rig();
    home.addThread({ id: "crashed", rollout: turn(false), updatedAtMs: NOW - STALE_LOCK_MS - 1000, locked: true });
    expect(viewOf(source, "crashed")?.status).toBe("ended");
  });

  it("does not follow a stale lock and does not call its open turn working", () => {
    const { home, source } = rig();
    home.addThread({ id: "crashed-open", rollout: turn(true), updatedAtMs: NOW - STALE_LOCK_MS - 1000, locked: true });
    expect(viewOf(source, "crashed-open")).toMatchObject({ status: "ended", facts: null });
  });

  it("stops following a chat once its last write is older than the recent window", () => {
    const { home, source, clock } = rig();
    home.addThread({ id: "w", rollout: turn(true), updatedAtMs: NOW });
    expect(viewOf(source, "w")?.status).toBe("working");
    clock.now = NOW + RECENT_MS + 1000;
    expect(viewOf(source, "w")).toMatchObject({ status: "ended", facts: null });
  });
});

describe("codex source listing and feed", () => {
  it("reads nothing from the files of ended chats and reads them whole when their feed is asked for", () => {
    const { home, source } = rig();
    home.addThread({ id: "e", rollout: turn(false), updatedAtMs: NOW - 3_600_000, title: "Old chat", createdAtMs: NOW - 4_000_000 });
    const view = viewOf(source, "e");
    expect(view).toMatchObject({ status: "ended", facts: null, startedAtMs: NOW - 4_000_000, updatedAtMs: NOW - 3_600_000, thread: { title: "Old chat" } });
    expect(source.activities("e").map((row) => row.kind)).toEqual(["user"]);
    expect(source.activities("e")).toHaveLength(1);
    expect(source.activities("unknown")).toEqual([]);
  });

  it("keeps a whole read while the file is unchanged, reads again when it changed, and keeps only the newest few", () => {
    const { home, source } = rig();
    for (let index = 0; index < 10; index += 1) home.addThread({ id: `c${index}`, rollout: turn(false), updatedAtMs: NOW - 3_600_000 - index });
    source.refresh();
    for (let index = 0; index < 10; index += 1) expect(source.activities(`c${index}`)).toHaveLength(1);
    home.append("c9", [codexLine.item({ type: "AgentMessage", content: [{ text: "more" }] }, T(9))]);
    expect(source.activities("c9")).toHaveLength(2);
    expect(source.activities("c0")).toHaveLength(1);
  });

  it("follows appended lines of a running chat and starts over when its file is replaced", () => {
    const { home, source } = rig();
    home.addThread({ id: "w", rollout: turn(true), updatedAtMs: NOW, locked: true });
    expect(source.refresh()[0]?.facts?.lastAssistantText).toBeNull();
    expect(source.activities("w")).toHaveLength(1);
    home.append("w", [codexLine.item({ type: "AgentMessage", content: [{ text: "Working on it." }] }, T(5)), codexLine.complete("t1", T(6))]);
    const view = source.refresh()[0];
    expect(view).toMatchObject({ status: "idle", facts: { lastAssistantText: "Working on it.", turnOpen: false } });
    expect(source.activities("w")).toHaveLength(2);
    writeFileSync(home.rolloutPath("w"), `${[codexLine.item({ type: "UserMessage", content: [{ text: "again" }] }, T(7))].join("\n")}\n`);
    expect(source.refresh()[0]?.facts?.lastAssistantText).toBeNull();
    expect(source.activities("w")).toHaveLength(1);
  });

  it("treats a loaded thread whose file does not exist yet as idle", () => {
    const { home, source } = rig();
    home.addThread({ id: "n", locked: true });
    expect(viewOf(source, "n")).toMatchObject({ status: "idle" });
    expect(source.activities("n")).toEqual([]);
  });

  it("re-reads the index only every scan interval and after invalidate, and drops chats that left the index", () => {
    const { home, source, clock } = rig(50, 10_000);
    home.addThread({ id: "a", updatedAtMs: NOW - 3_600_000 });
    expect(source.refresh()).toHaveLength(1);
    home.addThread({ id: "b", updatedAtMs: NOW - 3_600_000 });
    expect(source.refresh()).toHaveLength(1);
    source.invalidate();
    expect(source.refresh()).toHaveLength(2);
    clock.now += 10_000;
    home.addThread({ id: "c", updatedAtMs: NOW - 3_600_000 });
    expect(source.refresh()).toHaveLength(3);
  });

  it("lists nothing for a home that was removed from the list", () => {
    const home = createCodexHome();
    const homes = [{ path: home.dir, name: "h" }];
    const source = createCodexSource({ homes: () => homes, limit: 5, recentMs: RECENT_MS, scanMs: 0, now: () => NOW, log: quiet });
    home.addThread({ id: "a", updatedAtMs: NOW - 3_600_000 });
    expect(source.refresh()).toHaveLength(1);
    homes.length = 0;
    expect(source.refresh()).toEqual([]);
  });

  it("keeps a chat of a removed home until the next scan and drops it then", () => {
    const home = createCodexHome();
    const homes = [{ path: home.dir, name: "h" }];
    const clock = { now: NOW };
    const source = createCodexSource({ homes: () => homes, limit: 5, recentMs: RECENT_MS, scanMs: 10_000, now: () => clock.now, log: quiet });
    home.addThread({ id: "a", updatedAtMs: NOW - 3_600_000 });
    expect(source.refresh()).toHaveLength(1);
    homes.length = 0;
    expect(source.refresh()).toHaveLength(1);
    clock.now += 10_000;
    expect(source.refresh()).toEqual([]);
  });

  it("drops a chat that left the index", () => {
    const { home, source } = rig();
    home.addThread({ id: "a", updatedAtMs: NOW - 3_600_000 });
    home.addThread({ id: "b", updatedAtMs: NOW - 3_600_000 });
    expect(source.refresh()).toHaveLength(2);
    home.removeThread("a");
    expect(source.refresh().map((view) => view.id)).toEqual(["b"]);
  });

  it("lists the later homes when one cannot be read, keeps that home's last chats, and logs it once", () => {
    const [broken, fine] = [createCodexHome(), createCodexHome()];
    const lines: string[] = [];
    const homes = [{ path: broken.dir, name: "broken" }, { path: fine.dir, name: "fine" }];
    const source = createCodexSource({ homes: () => homes, limit: 5, recentMs: RECENT_MS, scanMs: 0, now: () => NOW, log: createLogger((line) => lines.push(line), () => new Date(NOW)) });
    broken.addThread({ id: "a", updatedAtMs: NOW - 3_600_000 });
    fine.addThread({ id: "b", updatedAtMs: NOW - 3_600_000 });
    expect(source.refresh().map((view) => view.id).toSorted()).toEqual(["a", "b"]);
    // a newer state database that is not one: Codex moved on, or the file is damaged
    writeFileSync(join(broken.dir, "state_6.sqlite"), "not a database");
    fine.addThread({ id: "c", updatedAtMs: NOW - 3_000_000 });
    expect(source.refresh().map((view) => view.id).toSorted()).toEqual(["a", "b", "c"]);
    expect(source.refresh().map((view) => view.id).toSorted()).toEqual(["a", "b", "c"]);
    expect(lines.filter((line) => line.includes("codex_refresh_failed"))).toEqual([expect.stringContaining('"home":"broken"')]);
  });

  it("limits the listing to the newest chats plus the loaded ones", () => {
    const { home, source } = rig(2);
    for (let index = 0; index < 5; index += 1) home.addThread({ id: `c${index}`, updatedAtMs: NOW - 3_600_000 - index * 1000 });
    home.lock("c4");
    expect(source.refresh().map((view) => view.id).toSorted()).toEqual(["c0", "c1", "c4"]);
  });
});
