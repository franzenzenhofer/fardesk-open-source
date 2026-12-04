import { describe, expect, it } from "vitest";
import { buildFacts, capabilitiesOf } from "./facts.js";
import type { FactsInput } from "./facts.js";
import type { PiFacts } from "./fold.js";

const FOLD: PiFacts = {
  id: "s1", cwd: "/work/project", startedAt: "2026-11-24T10:00:00.000Z", name: null, model: "m", turnOpen: false,
  updatedAt: "2026-11-24T10:05:00.000Z", firstUserText: "Fix the crawler\nand more", lastAssistantText: "Looked at it. Fixed.",
};
const input = (patch: Partial<FactsInput> = {}, fold: Partial<PiFacts> = {}): FactsInput => ({
  fold: { ...FOLD, ...fold }, home: "pi", status: "idle", owned: null, writtenAtMs: Date.parse("2026-11-24T10:06:00.000Z"), rpc: false, maxChars: 80, ...patch,
});

describe("pi chat facts", () => {
  it("builds the title from the name, else the first line of the first message, else the folder", () => {
    expect(buildFacts(input({}, { name: "Crawler" })).title).toBe("Crawler");
    expect(buildFacts(input()).title).toBe("Fix the crawler");
    expect(buildFacts(input({}, { firstUserText: null })).title).toBe("project");
    expect(buildFacts(input({}, { firstUserText: null, cwd: "/" })).title).toBe("/");
    expect(buildFacts(input({}, { firstUserText: null, cwd: " " })).title).toBe("pi");
    expect(buildFacts(input({ maxChars: 8 })).title).toBe("Fix t...");
  });

  it("summarises the last sentence of the last answer, or says it is working", () => {
    expect(buildFacts(input()).summary).toBe("Fixed.");
    expect(buildFacts(input({ status: "working" }, { lastAssistantText: null })).summary).toBe("Working...");
    expect(buildFacts(input({ status: "idle" }, { lastAssistantText: " " })).summary).toBe("");
  });

  it("takes the update time from the file, never before the start", () => {
    expect(buildFacts(input()).updatedAt).toBe("2026-11-24T10:06:00.000Z");
    expect(buildFacts(input({ writtenAtMs: 0 })).updatedAt).toBe("2026-11-24T10:00:00.000Z");
  });

  it("gives every chat read, live and name; a chat Fardesk runs also message and end, interrupt while it works; an ended one resume when pi may be started", () => {
    const base = ["list", "read", "live", "name"];
    expect(capabilitiesOf({ status: "idle", owned: null, rpc: true })).toEqual(base);
    expect(capabilitiesOf({ status: "ended", owned: null, rpc: false })).toEqual(base);
    expect(capabilitiesOf({ status: "ended", owned: null, rpc: true })).toEqual([...base, "resume"]);
    expect(capabilitiesOf({ status: "idle", owned: { pid: 1, state: "idle" }, rpc: true })).toEqual([...base, "message", "end"]);
    expect(capabilitiesOf({ status: "working", owned: { pid: 1, state: "working" }, rpc: true })).toEqual([...base, "message", "interrupt", "end"]);
  });

  it("shows how a chat can be answered and stopped", () => {
    expect(buildFacts(input({ status: "ended" }))).toMatchObject({ replyMode: "resume", canStop: false, owned: false, pid: null });
    expect(buildFacts(input({ status: "idle" })).replyMode).toBe("takeover");
    expect(buildFacts(input({ status: "working", owned: { pid: 7, state: "working" } }))).toMatchObject({ replyMode: "composer", canStop: true, owned: true, pid: 7 });
    expect(buildFacts(input({ status: "idle", owned: { pid: null, state: "idle" } }))).toMatchObject({ canStop: false, pid: null });
  });
});
