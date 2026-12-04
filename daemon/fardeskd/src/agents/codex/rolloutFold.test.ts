import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { codexLine } from "../../../test/support/codexHome.js";
import { fixturePath } from "../../../test/support/env.js";
import { activitySchema } from "../../contract/schema.js";
import { createRolloutFold } from "./rolloutFold.js";

const fixtureLines = (name: string): string[] => readFileSync(fixturePath("codex", name), "utf8").split("\n").filter((line) => line !== "");
const foldOf = (lines: string[]): ReturnType<typeof createRolloutFold> => {
  const fold = createRolloutFold();
  fold.apply(lines);
  return fold;
};
const T = (second: number): string => `2026-11-24T10:00:${String(second).padStart(2, "0")}.000Z`;

describe("rollout fold on the anonymised fixtures", () => {
  it("reads a finished chat: messages, model, folder, times, closed turn", () => {
    const fold = foldOf(fixtureLines("rollout-2026-01-01T10-00-00-ended.jsonl"));
    expect(fold.activities().map((row) => [row.kind, "text" in row ? row.text : ""])).toEqual([["user", "Hello"], ["assistant", "Hello"]]);
    expect(fold.facts()).toMatchObject({ cwd: "/Users/dev/project", model: "gpt-6.2-sol", startedAt: "2026-11-24T07:47:20.624Z", updatedAt: "2026-11-24T07:47:25.327Z", turnOpen: false, lastAssistantText: "Hello" });
  });

  it("reads a chat with a command and an open turn", () => {
    const fold = foldOf(fixtureLines("rollout-2026-01-02T10-00-00-toolcall.jsonl"));
    const rows = fold.activities();
    expect(rows.map((row) => row.kind)).toEqual(["user", "assistant", "tool"]);
    expect(rows[2]).toMatchObject({ tool: "Bash", title: "Ran ls ls ls", status: "ok", hasDetail: false, durationMs: 0 });
    expect(fold.facts().turnOpen).toBe(true);
    for (const row of rows) expect(activitySchema.safeParse(row).success).toBe(true);
  });
});

describe("rollout fold on every record type", () => {
  it("maps command, file change and MCP items to feed rows", () => {
    const fold = foldOf([
      codexLine.meta("t1", "/work/app", T(0)),
      codexLine.item({ type: "CommandExecution", command: ["/bin/zsh", "-lc", "npm test\nsecond line"], status: "completed", exit_code: 1, duration: { secs: 2, nanos: 500_000_000 } }, T(1)),
      codexLine.item({ type: "CommandExecution", command: ["ls"], status: "failed" }, T(2)),
      codexLine.item({ type: "CommandExecution", command: ["sleep", "9"], status: "inProgress", duration: { secs: 0 } }, T(3)),
      codexLine.item({ type: "CommandExecution", status: "completed" }, T(4)),
      codexLine.item({ type: "CommandExecution", command: ["bash", "-c", "echo", "hi"], status: "completed", exit_code: 0 }, T(4)),
      codexLine.item({ type: "FileChange", changes: { "/work/app/src/a.ts": { type: "update" }, "/work/app/b.ts": { type: "add" } } }, T(5)),
      codexLine.item({ type: "FileChange", changes: { "/elsewhere/c.ts": { type: "add" } } }, T(6)),
      codexLine.item({ type: "FileChange", changes: {} }, T(7)),
      codexLine.item({ type: "FileChange" }, T(8)),
      codexLine.item({ type: "McpToolCall", server: "docs", tool: "search", status: "completed", duration: { secs: 1, nanos: 0 } }, T(9)),
      codexLine.item({ type: "McpToolCall" }, T(10)),
      codexLine.item({ type: "Reasoning" }, T(11)),
      codexLine.item({ type: "UserMessage", content: [] }, T(12)),
      codexLine.item({ type: "AgentMessage", content: [{ type: "Text", text: "Done.\n\nAll green" }, { type: "Text" }, "x"] }, T(13)),
    ]);
    const rows = fold.activities();
    expect(rows.map((row) => ("title" in row ? row.title : row.kind))).toEqual(["Failed npm test", "Failed ls", "Running sleep 9...", "Ran command", "Ran echo hi", "Edited 2 files", "Edited c.ts", "search (docs)", "tool (mcp)", "assistant"]);
    expect(rows[0]).toMatchObject({ status: "error", durationMs: 2500 });
    expect(rows[1]).toMatchObject({ status: "error", durationMs: null });
    expect(rows[2]).toMatchObject({ status: "running", durationMs: null });
    expect(rows[5]).toMatchObject({ kind: "files", changed: ["src/a.ts", "b.ts"] });
    expect(rows[6]).toMatchObject({ kind: "files", changed: ["/elsewhere/c.ts"] });
    expect(rows[7]).toMatchObject({ tool: "mcp__docs__search", status: "ok", durationMs: 1000 });
    expect(rows[9]).toMatchObject({ kind: "assistant", text: "Done.\n\nAll green" });
    for (const row of rows) expect(activitySchema.safeParse(row).success).toBe(true);
    expect(fold.facts().lastAssistantText).toBe("Done.\n\nAll green");
  });

  it("follows turns: open until completed or aborted, several at once", () => {
    const fold = createRolloutFold();
    fold.apply([codexLine.started("a", T(1)), codexLine.started("b", T(2))]);
    expect(fold.facts().turnOpen).toBe(true);
    fold.apply([codexLine.complete("a", T(3))]);
    expect(fold.facts().turnOpen).toBe(true);
    fold.apply([codexLine.aborted("b", T(4))]);
    expect(fold.facts().turnOpen).toBe(false);
    fold.apply([JSON.stringify({ type: "event_msg", payload: { type: "task_started" } })]);
    expect(fold.facts().turnOpen).toBe(true);
    fold.apply([JSON.stringify({ type: "event_msg", payload: { type: "task_complete" } })]);
    expect(fold.facts().turnOpen).toBe(false);
  });

  it("reads old files without item_completed from the raw messages and drops injected context", () => {
    const fold = foldOf([
      codexLine.meta("old", "/work/old", T(0)),
      codexLine.message("developer", "system text", T(1)),
      codexLine.message("user", "<environment_context>cwd</environment_context>", T(2)),
      codexLine.message("user", "# PROJECT.md instructions for /work", T(3)),
      codexLine.message("user", "fix the build", T(4)),
      codexLine.message("assistant", "Fixed it.", T(5)),
      codexLine.message("user", "", T(6)),
    ]);
    expect(fold.activities().map((row) => [row.kind, "text" in row ? row.text : ""])).toEqual([["user", "fix the build"], ["assistant", "Fixed it."]]);
    expect(fold.facts().lastAssistantText).toBe("Fixed it.");
  });

  it("prefers item_completed rows over raw messages once a file has them", () => {
    const fold = foldOf([
      codexLine.message("user", "typed", T(1)),
      codexLine.item({ type: "UserMessage", content: [{ type: "text", text: "typed" }] }, T(2)),
      codexLine.message("assistant", "answer", T(3)),
    ]);
    expect(fold.activities()).toHaveLength(1);
    expect(fold.facts().lastAssistantText).toBeNull();
  });

  it("skips lines that are no JSON object, unknown types and bad timestamps, and keeps counting", () => {
    const fold = foldOf(["not json", "[1]", "", JSON.stringify({ type: "mystery", payload: 5 }), JSON.stringify({ type: "event_msg" }), JSON.stringify({ timestamp: "nope", type: "response_item", payload: { type: "other" } }), codexLine.item({ type: "UserMessage", content: [{ text: "first" }] }, T(1))]);
    expect(fold.activities()).toHaveLength(1);
    expect(fold.facts().updatedAt).toBe(T(1));
    expect(foldOf([JSON.stringify({ type: "x" })]).facts().updatedAt).toBe("1970-01-01T00:00:00.000Z");
  });

  it("keeps what it knew when a later record lacks a field, and skips an item_completed without an item", () => {
    const fold = foldOf([
      codexLine.meta("c", "/a", T(0)),
      codexLine.context("gpt-x", T(1)),
      JSON.stringify({ timestamp: T(2), type: "session_meta", payload: {} }),
      JSON.stringify({ timestamp: T(3), type: "turn_context", payload: {} }),
      JSON.stringify({ timestamp: T(4), type: "event_msg", payload: { type: "item_completed" } }),
      codexLine.item({ type: "UserMessage" }, T(5)),
      codexLine.item({ type: "FileChange", changes: { "rel/x.ts": {} } }, T(6)),
    ]);
    expect(fold.facts()).toMatchObject({ id: "c", cwd: "/a", model: "gpt-x", startedAt: T(0) });
    expect(fold.activities().map((row) => row.kind)).toEqual(["files"]);
    const bare = foldOf([codexLine.item({ type: "FileChange", changes: { "/abs/y.ts": {} } }, T(1))]);
    expect(bare.activities()).toMatchObject([{ changed: ["/abs/y.ts"] }]);
  });

  it("takes the folder from the turn context and keeps ids stable between folds", () => {
    const lines = [codexLine.meta("c", "/a", T(0)), codexLine.context("gpt-x", T(1), "/b"), codexLine.item({ type: "UserMessage", content: [{ text: "hi" }] }, T(2))];
    expect(foldOf(lines).facts()).toMatchObject({ id: "c", cwd: "/b", model: "gpt-x" });
    const split = createRolloutFold();
    split.apply(lines.slice(0, 2));
    split.apply(lines.slice(2));
    expect(split.activities().map((row) => row.id)).toEqual(foldOf(lines).activities().map((row) => row.id));
  });
});
