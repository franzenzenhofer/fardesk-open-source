// The fold of a pi session file: fixtures made from real pi 1.5.2 files (anonymised), plus hand-made lines for the edges.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fixturePath } from "../../../test/support/env.js";
import { piLine } from "../../../test/support/piHome.js";
import { activitySchema } from "../../contract/schema.js";
import { createPiFold } from "./fold.js";

const linesOf = (fixture: string): string[] => readFileSync(fixturePath("pi", fixture), "utf8").split("\n").filter((line) => line !== "");

function folded(lines: string[]): ReturnType<typeof createPiFold> {
  const fold = createPiFold();
  fold.apply(lines);
  return fold;
}

const HEADER = piLine.header("sid", "/work/project");
const entry = (record: Record<string, unknown>): string => JSON.stringify({ timestamp: "2026-11-24T10:00:05.000Z", ...record });
const message = (id: string, parentId: string | null, body: Record<string, unknown>): string => entry({ type: "message", id, parentId, message: body });

describe("the pi session fold on real files", () => {
  it("folds a chat with parallel tool calls into user, tool and assistant rows, every call joined to its result", () => {
    const fold = folded(linesOf("session-with-tools.jsonl"));
    const rows = fold.activities();
    expect(rows.map((row) => row.kind)).toEqual(["user", "tool", "tool", "tool", "tool", "assistant", "tool"]);
    for (const row of rows) expect(activitySchema.safeParse(row).success).toBe(true);
    expect(rows[1]).toMatchObject({ id: "pi-call_0006", tool: "bash", title: "Ran ls", status: "ok", durationMs: 18, hasDetail: false });
    expect(rows[3]).toMatchObject({ durationMs: 27_949 });
    expect(rows[5]).toMatchObject({ kind: "assistant", text: "neutral assistant answer" });
    expect(fold.facts()).toMatchObject({
      id: "00000000-0000-7000-8000-000000000001", cwd: "/Users/dev/project", name: null, model: "example/small-model",
      turnOpen: true, firstUserText: "neutral user request", lastAssistantText: "neutral assistant answer",
    });
    expect(fold.unsupported()).toBe(false);
  });

  it("shows an interrupt and a model error as notices, takes the name from session_info and closes the turn", () => {
    const fold = folded(linesOf("session-aborted-error-edit.jsonl"));
    expect(fold.activities().map((row) => (row.kind === "system" || row.kind === "user" ? row.text : row.kind))).toEqual(["neutral user request", "Interrupted", "Error: neutral error"]);
    expect(fold.facts()).toMatchObject({ name: "neutral session name", turnOpen: false, lastAssistantText: null });
  });

  it("folds the same rows however the lines arrive", () => {
    const lines = linesOf("session-with-tools.jsonl");
    const pieces = createPiFold();
    for (const line of lines) pieces.apply([line]);
    expect(pieces.activities()).toEqual(folded(lines).activities());
  });
});

describe("the pi session fold on edge cases", () => {
  it("has nothing before the header and skips lines it does not understand", () => {
    const fold = createPiFold();
    fold.apply([message("a", null, { role: "user", content: "early" }), "not json", "[]", JSON.stringify({ id: "x" })]);
    expect(fold.facts()).toBeNull();
    expect(fold.activities()).toEqual([]);
    fold.apply([HEADER, "{broken", JSON.stringify({ type: "message" }), entry({ type: "mystery", id: "m", parentId: null }), message("a", "m", { role: "user", content: "hello" })]);
    expect(fold.activities().map((row) => row.kind)).toEqual(["user"]);
    expect(fold.facts()?.turnOpen).toBe(true);
  });

  it("reads a user message given as a plain string, and skips pi's own prompt, unknown roles and empty text", () => {
    const fold = folded([HEADER, message("a", null, { role: "system", content: "prompt" }), message("b", "a", { role: "user", content: "plain text" }), message("c", "b", { role: "bash" }), message("d", "c", { role: "user", content: [{ type: "image" }] })]);
    expect(fold.activities()).toMatchObject([{ kind: "user", text: "plain text" }]);
  });

  it("refuses a file of another session format version and counts it as unreadable", () => {
    const fold = folded([piLine.header("sid", "/work/project", "2026-11-24T10:00:00.000Z", 2), piLine.user("a", null, "hi")]);
    expect(fold.unsupported()).toBe(true);
    expect(fold.facts()).toBeNull();
    expect(folded([JSON.stringify({ type: "session", version: 3 })]).facts()).toBeNull();
  });

  it("follows the active branch from the newest record, not every line", () => {
    const fold = folded([HEADER, piLine.user("a", null, "first"), piLine.assistant("b", "a", "old branch"), piLine.assistant("c", "a", "new branch")]);
    expect(fold.activities().map((row) => (row.kind === "assistant" ? row.text : row.kind))).toEqual(["user", "new branch"]);
    expect(fold.facts()?.lastAssistantText).toBe("new branch");
  });

  it("stops at a missing parent and at a loop", () => {
    expect(folded([HEADER, piLine.user("b", "gone", "orphan")]).activities()).toHaveLength(1);
    expect(folded([HEADER, piLine.user("a", "b", "one"), piLine.user("b", "a", "two")]).activities()).toHaveLength(2);
  });

  it("keeps the newest non-empty name, the newest model and ignores side records as the newest record", () => {
    const fold = folded([
      HEADER,
      entry({ type: "model_change", id: "m1", parentId: null, provider: "p", modelId: "one" }),
      piLine.user("a", "m1", "go"),
      entry({ type: "model_change", id: "m2", parentId: "a", modelId: "two" }),
      entry({ type: "session_info", id: "s1", parentId: "m2", name: "  Named  " }),
      entry({ type: "session_info", id: "s2", parentId: "s1", name: "   " }),
      entry({ type: "usage", id: "u1", parentId: "s2" }),
    ]);
    expect(fold.facts()).toMatchObject({ name: "Named", model: "two" });
    expect(fold.activities()).toHaveLength(1);
    const unnamed = folded([HEADER, entry({ type: "model_change", id: "m", parentId: null }), entry({ type: "session_info", id: "s", parentId: "m" })]);
    expect(unnamed.facts()).toMatchObject({ name: null, model: null });
  });

  it("shows compactions, branch summaries and displayed custom messages as notices, and skips a hidden one", () => {
    const fold = folded([
      HEADER,
      entry({ type: "compaction", id: "a", parentId: null, summary: "s" }),
      entry({ type: "branch_summary", id: "b", parentId: "a", summary: "s" }),
      entry({ type: "custom_message", id: "c", parentId: "b", display: true, content: "from an extension" }),
      entry({ type: "custom_message", id: "d", parentId: "c", display: false, content: "hidden" }),
      entry({ type: "custom_message", id: "e", parentId: "d", display: true, content: "" }),
    ]);
    expect(fold.activities().map((row) => (row.kind === "system" ? row.text : row.kind))).toEqual(["Conversation compacted", "Branch summary", "from an extension"]);
  });

  it("takes the time of a record from the line, else the one before it, and the epoch before everything", () => {
    const fold = folded([HEADER, JSON.stringify({ type: "message", id: "a", parentId: null, timestamp: "garbage", message: { role: "user", content: "hi" } })]);
    expect(fold.activities()[0]?.ts).toBe("2026-11-24T10:00:00.000Z");
    const bare = folded([JSON.stringify({ type: "session", version: 3, id: "s", cwd: "/w" }), JSON.stringify({ type: "message", id: "a", parentId: null, message: { role: "user", content: "hi" } })]);
    expect(bare.facts()?.startedAt).toBe("1970-01-01T00:00:00.000Z");
  });
});

describe("tool rows", () => {
  const call = (id: string, tool: string, args: Record<string, unknown>): Record<string, unknown> => ({ type: "toolCall", id, name: tool, arguments: args });
  const result = (id: string, parentId: string, callId: string, isError: boolean): string => message(id, parentId, { role: "toolResult", toolCallId: callId, content: [], isError, durationMs: 4.6 });

  it("titles each tool by what it acted on, and shows a call without a result as running only while its turn is open", () => {
    const calls = [call("c1", "read", { path: "/work/project/src/a.ts" }), call("c2", "grep", { pattern: "needle" }), call("c3", "mystery", {}), call("c4", "bash", { command: "echo `x`\nmore" })];
    const open = folded([HEADER, piLine.user("u", null, "go"), message("a", "u", { role: "assistant", content: calls, stopReason: "toolUse" }), result("r1", "a", "c1", false)]);
    expect(open.activities().filter((row) => row.kind === "tool").map((row) => [row.title, row.status])).toEqual([["Read a.ts", "ok"], ["Searching needle...", "running"], ["Using mystery...", "running"], ["Running echo 'x'...", "running"]]);
    const stopped = folded([HEADER, piLine.user("u", null, "go"), message("a", "u", { role: "assistant", content: calls, stopReason: "stop" })]);
    expect(stopped.activities().filter((row) => row.kind === "tool").map((row) => row.status)).toEqual(["error", "error", "error", "error"]);
    expect(stopped.activities()[1]).toMatchObject({ title: "Failed: read a.ts" });
  });

  it("shows a finished edit or write as a changed file relative to the folder, and a failed one as a failed tool", () => {
    const fold = folded([
      HEADER, piLine.user("u", null, "go"),
      message("a", "u", { role: "assistant", content: [call("e1", "edit", { path: "/work/project/src/a.ts" }), call("w1", "write", { file_path: "docs/b.md" }), call("e2", "edit", { path: "/x/c.ts" }), call("e3", "edit", {})], stopReason: "toolUse" }),
      result("r1", "a", "e1", false), result("r2", "r1", "w1", false), result("r3", "r2", "e2", true),
    ]);
    const rows = fold.activities();
    expect(rows[1]).toMatchObject({ kind: "files", title: "Edited a.ts", changed: ["src/a.ts"] });
    expect(rows[2]).toMatchObject({ kind: "files", title: "Wrote b.md", changed: ["docs/b.md"] });
    expect(rows[3]).toMatchObject({ kind: "tool", status: "error", title: "Failed: used c.ts" });
    expect(rows[4]).toMatchObject({ kind: "tool", status: "running", title: "Using edit..." });
  });

  it("titles a tool named like a member of every object as any other unknown tool", () => {
    const calls = [call("p1", "constructor", {}), call("p2", "toString", { path: "/work/project/a.ts" })];
    const fold = folded([HEADER, piLine.user("u", null, "go"), message("a", "u", { role: "assistant", content: calls, stopReason: "toolUse" }), result("r1", "a", "p2", false)]);
    expect(fold.activities().map((row) => (row.kind === "tool" ? row.title : row.kind))).toEqual(["user", "Using constructor...", "Used a.ts"]);
  });

  it("skips a call or a result that names no id, and survives a result without a duration", () => {
    const fold = folded([HEADER, piLine.user("u", null, "go"), message("a", "u", { role: "assistant", content: [{ type: "toolCall", name: "bash" }, call("k", "bash", { command: "ls" })], stopReason: "toolUse" }), message("r", "a", { role: "toolResult" }), message("r2", "r", { role: "toolResult", toolCallId: "k" })]);
    expect(fold.activities().filter((row) => row.kind === "tool")).toMatchObject([{ status: "ok", durationMs: null }]);
  });

  it("copes with an assistant message without content, blocks that are not objects, text blocks without text and calls without arguments", () => {
    const fold = folded([
      HEADER, piLine.user("u", null, "go"),
      message("a", "u", { role: "assistant", stopReason: "stop" }),
      message("b", "a", { role: "assistant", content: ["text", { type: "text" }, { type: "toolCall", id: "k", name: "bash" }], stopReason: "stop" }),
      message("c", "b", { role: "user", content: [{ type: "text" }, { type: "text", text: "second" }, "stray"] }),
    ]);
    expect(fold.activities().map((row) => (row.kind === "tool" ? row.title : row.kind))).toEqual(["user", "Running bash...", "user"]);
    expect(fold.activities()[2]).toMatchObject({ text: "second" });
  });

  it("keeps a long command short, and falls back to the tool name when the arguments say nothing", () => {
    const long = `echo ${"x".repeat(100)}`;
    const fold = folded([HEADER, piLine.user("u", null, "go"), message("a", "u", { role: "assistant", content: [call("k", "bash", { command: long }), call("n", "bash", { command: "   " })], stopReason: "stop" })]);
    const titles = fold.activities().filter((row) => row.kind === "tool").map((row) => row.title);
    expect(titles[0]?.length).toBeLessThan(70);
    expect(titles[0]).toContain("...");
    expect(titles[1]).toBe("Failed: ran bash");
  });

  it("shows a stop with an error but no message as a generic error, and cuts a long message", () => {
    const fold = folded([HEADER, piLine.user("u", null, "go"), message("a", "u", { role: "assistant", content: [], stopReason: "error" }), message("b", "a", { role: "assistant", content: [], stopReason: "error", errorMessage: "e".repeat(500) })]);
    const texts = fold.activities().flatMap((row) => (row.kind === "system" ? [row.text] : []));
    expect(texts[0]).toBe("Error: the model call failed");
    expect(texts[1]).toHaveLength("Error: ".length + 200);
  });
});
