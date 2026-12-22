import { describe, expect, it } from "vitest";
import { NO_LABEL } from "../../service/labelStore.js";
import { decorate } from "../../sessions/decorate.js";
import { sessionSummarySchema } from "../../contract/schema.js";
import { buildCodexFacts } from "./codexSummary.js";
import type { CodexSummaryInput } from "./codexSummary.js";
import type { CodexView } from "./codexSource.js";
import type { CodexThread } from "./threadIndex.js";

const THREAD: CodexThread = { id: "t1", rolloutPath: "/x.jsonl", cwd: "/work/project", title: "", name: null, firstUserMessage: "", model: null, createdAtMs: 1_000_000, updatedAtMs: 2_000_000 };
const FACTS = { id: "t1", cwd: "/work/project", model: "gpt-x", startedAt: null, updatedAt: null, turnOpen: false, lastAssistantText: null };

const input = (view: Partial<CodexView> = {}, thread: Partial<CodexThread> = {}): CodexSummaryInput => ({
  view: { id: "t1", home: ".codex", thread: { ...THREAD, ...thread }, status: "ended", facts: null, startedAtMs: 1_000_000, updatedAtMs: 2_000_000, stale: false, ...view },
  maxChars: 20,
});

describe("codex summary", () => {
  it("builds a read only session that validates against the contract", () => {
    const facts = buildCodexFacts(input({ status: "idle", facts: { ...FACTS, lastAssistantText: "Fixed the bug. All tests pass now, nothing else left." } }));
    const summary = facts === null ? null : decorate(facts, "codex", { label: NO_LABEL, muted: false, autoColor: null });
    expect(summary).toMatchObject({ agent: "codex", status: "idle", waitingFor: null, owned: false, replyMode: "takeover", canStop: false, pid: null, home: ".codex", summary: "All tests pass no...", model: "gpt-x", permissionMode: null, startedAt: "1970-01-01T00:16:40.000Z", updatedAt: "1970-01-01T00:33:20.000Z" });
    expect(sessionSummarySchema.safeParse(summary).success).toBe(true);
  });

  it("carries the capabilities of its agent: listed, read, live and the name, nothing that writes", () => {
    expect(buildCodexFacts(input())?.capabilities).toEqual(["list", "read", "live", "name"]);
  });

  it("offers resume for an ended chat and says what a working chat without a message does", () => {
    expect(buildCodexFacts(input())).toMatchObject({ replyMode: "resume", summary: "" });
    expect(buildCodexFacts(input({ status: "working", facts: FACTS }))).toMatchObject({ summary: "Working..." });
    expect(buildCodexFacts(input({ status: "working", facts: { ...FACTS, lastAssistantText: "  " } }))).toMatchObject({ summary: "Working..." });
  });

  it("names a chat by its name, else its title, else the first line of its first message, else the folder", () => {
    expect(buildCodexFacts(input({}, { name: "Named", title: "Title" }))?.title).toBe("Named");
    expect(buildCodexFacts(input({}, { title: "Title" }))?.title).toBe("Title");
    expect(buildCodexFacts(input({}, { firstUserMessage: "Fix `it`\nplease" }))?.title).toBe("Fix 'it'");
    expect(buildCodexFacts(input())?.title).toBe("project");
    expect(buildCodexFacts(input({}, { cwd: "/", name: " " }))?.title).toBe("/");
  });

  it("takes folder and model from the rollout when it is followed, and the thread otherwise", () => {
    expect(buildCodexFacts(input({ facts: { ...FACTS, cwd: "/other", model: "gpt-y" } }, { model: "gpt-z" }))).toMatchObject({ cwd: "/other", model: "gpt-y" });
    expect(buildCodexFacts(input({}, { model: "gpt-z" }))).toMatchObject({ cwd: "/work/project", model: "gpt-z" });
  });

  it("never lets a chat start after its last update", () => {
    expect(buildCodexFacts(input({ startedAtMs: 5_000_000 }))?.startedAt).toBe("1970-01-01T00:33:20.000Z");
  });

  it("offers resume for an ended chat and nothing more for a live one when Fardesk can run Codex, and nothing that writes when it cannot", () => {
    expect(buildCodexFacts({ ...input(), writable: true })?.capabilities).toEqual(["list", "read", "live", "name", "resume"]);
    expect(buildCodexFacts({ ...input({ status: "idle", facts: FACTS }), writable: true })?.capabilities).toEqual(["list", "read", "live", "name"]);
    expect(buildCodexFacts({ ...input(), owned: { state: "idle", pid: null } })?.capabilities).toEqual(["list", "read", "live", "name"]);
  });

  it("shows a chat Fardesk drives by Fardesk's own turn: working while it runs, idle between turns, with a composer", () => {
    const working = buildCodexFacts({ ...input({ status: "idle", facts: FACTS }), writable: true, owned: { state: "working", pid: 42 } });
    expect(working).toMatchObject({ status: "working", owned: true, replyMode: "composer", canStop: true, pid: 42, summary: "Working..." });
    expect(working?.capabilities).toEqual(["list", "read", "live", "name", "message", "interrupt", "end"]);
    const between = buildCodexFacts({ ...input(), writable: true, owned: { state: "idle", pid: null } });
    expect(between).toMatchObject({ status: "idle", owned: true, replyMode: "composer", canStop: false, pid: null });
    expect(between?.capabilities).toEqual(["list", "read", "live", "name", "message", "end"]);
  });

  it("keeps Stop and End on a turn Fardesk runs while the index row cannot be read (#508)", () => {
    const working = buildCodexFacts({ ...input({ stale: true, facts: FACTS }), writable: true, asks: true, owned: { state: "working", pid: 42 } });
    expect(working).toMatchObject({ canStop: true, capabilities: ["list", "read", "live", "name", "interrupt", "end"] });
    expect(buildCodexFacts({ ...input({ stale: true }), writable: true })?.capabilities).toEqual(["list", "read", "live", "name"]);
  });

  it("is no session without a working folder", () => {
    expect(buildCodexFacts(input({}, { cwd: "" }))).toBeNull();
  });
});
