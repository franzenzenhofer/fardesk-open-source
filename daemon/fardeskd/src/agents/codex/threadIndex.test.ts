import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { createCodexHome } from "../../../test/support/codexHome.js";
import { makeTempDir } from "../../../test/support/env.js";
import { lockedThreadIds, readThreads, stateDatabase, TITLE_SOURCE_CHARS } from "./threadIndex.js";

const NOW = Date.UTC(2026, 10, 24, 10, 0, 0);

describe("thread index", () => {
  it("lists the newest chats, leaves out archived and sub-agent threads, and adds the loaded ones", () => {
    const home = createCodexHome();
    home.addThread({ id: "old", updatedAtMs: NOW - 5000, title: "Oldest" });
    home.addThread({ id: "mid", updatedAtMs: NOW - 2000, name: "Named", title: "Mid", model: "gpt-x", firstUserMessage: "hello" });
    home.addThread({ id: "new", updatedAtMs: NOW - 1000, title: "Newest" });
    home.addThread({ id: "gone", updatedAtMs: NOW, archived: true });
    home.addThread({ id: "child", updatedAtMs: NOW, source: '{"subagent":{"thread_spawn":{}}}' });
    const threads = readThreads(home.dir, 2, new Set(["old", "gone"])).threads;
    expect(threads.map((thread) => thread.id)).toEqual(["new", "mid", "old"]);
    expect(threads[1]).toMatchObject({ name: "Named", model: "gpt-x", firstUserMessage: "hello", rolloutPath: home.rolloutPath("mid"), updatedAtMs: NOW - 2000 });
  });

  it("reads only the start of a megabyte title, name and first message: a title never needs more (#435)", () => {
    const home = createCodexHome();
    const huge = `Fix the hero\n${"x".repeat(1_000_000)}`;
    home.addThread({ id: "big", title: huge, name: huge, firstUserMessage: huge });
    const [thread] = readThreads(home.dir, 5, new Set()).threads;
    for (const text of [thread?.title, thread?.name, thread?.firstUserMessage]) {
      expect(text?.length).toBe(TITLE_SOURCE_CHARS);
      expect(text?.startsWith("Fix the hero\n")).toBe(true);
    }
  });

  it("makes a relative rollout path absolute inside the home", () => {
    const home = createCodexHome();
    home.addThread({ id: "rel", relativePath: true });
    expect(readThreads(home.dir, 5, new Set()).threads[0]?.rolloutPath).toBe(home.rolloutPath("rel"));
  });

  it("lists nothing for a home without a state database, and picks the newest database version", () => {
    const empty = makeTempDir("fd-codex-");
    expect(stateDatabase(empty)).toBeNull();
    expect(readThreads(empty, 5, new Set())).toEqual({ threads: [], rejected: [], uncertain: new Set() });
    expect(stateDatabase(join(empty, "missing"))).toBeNull();
    writeFileSync(join(empty, "state_5.sqlite"), "");
    writeFileSync(join(empty, "state_12.sqlite"), "");
    writeFileSync(join(empty, "state_5.sqlite-wal"), "");
    expect(stateDatabase(empty)).toBe(join(empty, "state_12.sqlite"));
  });

  it("fails loudly on a database that is not a thread index", () => {
    const dir = makeTempDir("fd-codex-");
    writeFileSync(join(dir, "state_5.sqlite"), "not a database");
    expect(() => readThreads(dir, 5, new Set())).toThrow();
  });

  it("leaves out a row that does not fit and lists the others of the home", () => {
    const home = createCodexHome();
    home.addThread({ id: "odd", updatedAtMs: NOW - 1000 });
    home.addThread({ id: "fine", updatedAtMs: NOW - 2000 });
    const database = new DatabaseSync(join(home.dir, "state_5.sqlite"));
    database.prepare("UPDATE threads SET created_at_ms = 'soon' WHERE id = 'odd'").run();
    database.close();
    const read = readThreads(home.dir, 5, new Set(["odd"]), new Set(["odd", "fine"]));
    expect(read.threads.map((thread) => thread.id)).toEqual(["fine"]);
    expect(read.rejected).toEqual([{ id: "odd", fields: ["created_at_ms"] }]);
    expect([...read.uncertain]).toEqual(["odd"]);
  });

  it("reads the writer locks and ignores the coordination lock", () => {
    const home = createCodexHome();
    home.lock("abc");
    writeFileSync(join(home.dir, "thread-writer-locks", ".coordination.lock"), "");
    writeFileSync(join(home.dir, "thread-writer-locks", "notes.txt"), "");
    expect([...lockedThreadIds(home.dir)]).toEqual(["abc"]);
    const bare = makeTempDir("fd-codex-");
    expect(lockedThreadIds(bare).size).toBe(0);
    mkdirSync(join(bare, "thread-writer-locks"));
    expect(lockedThreadIds(bare).size).toBe(0);
  });
});
