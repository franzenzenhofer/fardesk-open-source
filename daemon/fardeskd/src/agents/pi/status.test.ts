import { describe, expect, it } from "vitest";
import { statusesOf } from "./status.js";
import type { StatusEntry } from "./status.js";

const NOW = 10_000_000;
const RECENT = 600_000;
type Entry = StatusEntry & { key: string };
const entry = (key: string, patch: Partial<StatusEntry> = {}): Entry => ({ key, cwd: "/work/a", lastWriteMs: NOW - 1000, turnOpen: false, owned: null, ...patch });
const statuses = (entries: Entry[], counts: [string, number][]): Record<string, string> =>
  Object.fromEntries(statusesOf({ entries, counts: new Map(counts), now: NOW, recentMs: RECENT }).map((found) => [found.entry.key, found.status]));

describe("pi chat status", () => {
  it("is ended without a pi process in the folder, however fresh the file", () => {
    expect(statuses([entry("a")], [])).toEqual({ a: "ended" });
    expect(statuses([entry("a", { turnOpen: true })], [["/work/other", 1]])).toEqual({ a: "ended" });
  });

  it("is idle with a process and a recent write, working with a turn open", () => {
    expect(statuses([entry("a")], [["/work/a", 1]])).toEqual({ a: "idle" });
    expect(statuses([entry("a", { turnOpen: true })], [["/work/a", 1]])).toEqual({ a: "working" });
  });

  it("is ended with a process but a long quiet file and no open turn, and live again by an open turn alone", () => {
    expect(statuses([entry("a", { lastWriteMs: NOW - RECENT - 1 })], [["/work/a", 1]])).toEqual({ a: "ended" });
    expect(statuses([entry("a", { lastWriteMs: NOW - RECENT - 1, turnOpen: true })], [["/work/a", 1]])).toEqual({ a: "working" });
  });

  it("gives the processes of a folder to its newest files, as many as there are processes", () => {
    const entries = [entry("old", { lastWriteMs: NOW - 3000 }), entry("new", { lastWriteMs: NOW - 1000 }), entry("mid", { lastWriteMs: NOW - 2000 })];
    expect(statuses(entries, [["/work/a", 1]])).toEqual({ new: "idle", mid: "ended", old: "ended" });
    expect(statuses(entries, [["/work/a", 2]])).toEqual({ new: "idle", mid: "idle", old: "ended" });
  });

  it("takes a chat Fardesk runs from its owner, and does not count it as a terminal chat", () => {
    const entries = [entry("mine", { owned: "working", lastWriteMs: NOW }), entry("terminal", { lastWriteMs: NOW - 1000 })];
    expect(statuses(entries, [["/work/a", 1]])).toEqual({ mine: "working", terminal: "idle" });
    expect(statuses([entry("mine", { owned: "idle" })], [])).toEqual({ mine: "idle" });
  });
});
