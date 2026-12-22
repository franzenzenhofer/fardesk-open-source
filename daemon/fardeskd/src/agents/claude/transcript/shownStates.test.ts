// Every state of a chat the terminal shows and the phone used to drop or to show as the user's own words.
import { describe, expect, it } from "vitest";
import { CWD, assistant, at, parseObject, say, system, toolResult, toolUse, user } from "../../../../test/support/transcriptLines.js";
import type { Activity } from "../../../contract/schema.js";
import type { TranscriptLine } from "./lineTypes.js";
import { mapActivities } from "./mapper.js";
import { SHELL_CUT_MARK, SHELL_OUTPUT_MAX } from "./shellCommand.js";
import { NOTE_TEXT_MAX } from "./systemText.js";
import { summarise } from "./summary.js";
import { SUBAGENT_REPORT_TEXT } from "./userText.js";

const DRAFT = "/Users/dev/.claude/plans/11111111-1111-4111-8111-111111111111-drafts/plan-for-review.md";
const PLAN = "# Soften the smear\n\n- one\n- two";

const rowsOf = (lines: TranscriptLine[]): Activity[] => mapActivities(lines, { cwd: CWD });
const shown = (lines: TranscriptLine[]): string[] => rowsOf(lines).map((row) => `${row.kind}: ${"text" in row ? row.text : "title" in row ? row.title : ""}`);
const attachment = (second: number, body: Record<string, unknown>): TranscriptLine =>
  parseObject({ type: "attachment", uuid: `line-${second}`, timestamp: at(second), isSidechain: false, cwd: CWD, attachment: body });

describe("plans", () => {
  it("shows the plan of the plan sidebar whole, as a message after the step", () => {
    const lines = [toolUse(1, "t1", "Write", { file_path: DRAFT, content: PLAN }), toolResult(2, "t1", "File created")];
    expect(rowsOf(lines)).toMatchObject([
      { kind: "tool", id: "t1", title: "Wrote the plan" },
      { kind: "assistant", id: "t1#plan", origin: "plan", text: `**Plan**\n\n${PLAN}` },
    ]);
  });

  it("shows the whole new text after an edit, also when the new words hold a replacement pattern", () => {
    const input = { file_path: DRAFT, old_string: "- two", new_string: "- $& three" };
    const result = { line: { toolUseResult: { filePath: DRAFT, originalFile: PLAN, structuredPatch: [] } } };
    const lines = [toolUse(1, "t1", "Edit", input), toolResult(2, "t1", "updated", result)];
    expect(shown(lines)).toEqual(["tool: Edited the plan", "assistant: **Plan, revised**\n\n# Soften the smear\n\n- one\n- $& three"]);
  });

  it("shows the start click in the plan sidebar as the user's own words", () => {
    const click = parseObject({ type: "user", uuid: "line-1", timestamp: at(1), isSidechain: false, cwd: CWD, origin: { kind: "plugin", name: "cc-plugin-plan", asUser: true }, message: { role: "user", content: "Start the plan" } });
    expect(shown([click])).toEqual(["user: Start the plan"]);
  });

  it("keeps the plan of ExitPlanMode in the chat after the decision, and says which one it was", () => {
    const call = toolUse(1, "t1", "ExitPlanMode", { plan: PLAN });
    expect(shown([call, toolResult(2, "t1", "ok")])).toEqual(["tool: Showed the plan", `assistant: **Plan, approved**\n\n${PLAN}`]);
    const refused = toolResult(2, "t1", "no", { isError: true, line: { toolDenialKind: "user-rejected" } });
    expect(shown([call, refused])).toEqual(["tool: Denied: the plan", `assistant: **Plan, not approved**\n\n${PLAN}`]);
  });

  it("shows no plan while it is undecided or being written, after a failed write, or for any other file", () => {
    expect(shown([toolUse(1, "t1", "ExitPlanMode", { plan: PLAN })])).toHaveLength(1);
    expect(shown([toolUse(1, "t1", "Write", { file_path: DRAFT, content: PLAN })])).toHaveLength(1);
    const failed = [toolUse(1, "t1", "Write", { file_path: DRAFT, content: PLAN }), toolResult(2, "t1", "no space", { isError: true })];
    expect(shown(failed)).toHaveLength(1);
    const other = [toolUse(1, "t1", "Write", { file_path: "/work/project/docs/plan.md", content: PLAN }), toolResult(2, "t1", "ok")];
    expect(shown(other)).toEqual(["tool: Wrote plan.md"]);
  });
});

describe("messages nobody typed here", () => {
  const frame = (words: string): string => `<cross-session-message from="uds:/tmp/a.sock" from-name="api-gateway" from-mode="default">\n${words}\n</cross-session-message>`;
  const origin = { kind: "peer", from: "uds:/tmp/a.sock", name: "api-gateway", body: "The tests are green." };
  const sent = `Another Claude session sent a message:\n${frame("The tests are green.")}\n\nThis came from another Claude session`;

  it("names the other session instead of showing its message as the user's own", () => {
    const row = rowsOf([user(1, sent, { isMeta: true, origin })])[0];
    expect(row).toMatchObject({ kind: "assistant", origin: "session", text: '**Message from "api-gateway"**\n\nThe tests are green.' });
  });

  it("reads the words from the frame when the line does not repeat them, and copes without a name", () => {
    const bare = { kind: "peer", from: "uds:/tmp/a.sock" };
    expect(shown([user(1, sent, { isMeta: true, origin: bare })])).toEqual(["assistant: **Message from another session**\n\nThe tests are green."]);
  });

  it("shows a message absorbed mid-turn once, also when its real line follows", () => {
    const queued = attachment(1, { type: "queued_command", commandMode: "prompt", prompt: frame("The tests are green."), origin, isMeta: true });
    expect(shown([queued, user(2, sent, { isMeta: true, origin })])).toEqual(['assistant: **Message from "api-gateway"**\n\nThe tests are green.']);
  });

  it("keeps a message the owner sent from the app as his own", () => {
    const own = `Another Claude session sent a message:\n<cross-session-message from="fardesk">\nPlease go on.\n</cross-session-message>`;
    expect(shown([user(1, own, { isMeta: true, origin: { kind: "peer", from: "fardesk" } })])).toEqual(["user: Please go on."]);
  });

  it("notes the report of a subagent, without its text", () => {
    const report = '<agent-message from="a1">\n[Subagent hand-back] long report\n</agent-message>';
    const from = { kind: "peer", from: "a1", senderTaskId: "a1", body: "long report" };
    expect(shown([user(1, report, { isMeta: true, origin: from })])).toEqual([`system: ${SUBAGENT_REPORT_TEXT}`]);
  });

  it("does not put a goal's own prompt into the user's mouth", () => {
    expect(shown([user(1, "Goal set: all green", { origin: { kind: "auto-continuation" } })])).toEqual(["system: Goal set: all green"]);
  });

  it("never uses a plan or another session's message as the summary of the chat", () => {
    const lines = [say(1, "I am done."), user(2, sent, { isMeta: true, origin }), toolUse(3, "t1", "ExitPlanMode", { plan: PLAN }), toolResult(4, "t1", "ok")];
    expect(summarise(lines, 80).summary).toBe("I am done.");
  });
});

describe("commands the user ran in the terminal", () => {
  it("shows a ! command and what it printed", () => {
    const lines = [user(1, "<bash-input>ls -alF</bash-input>"), user(2, "<bash-stdout>total 8\n-rw-r--r--  1 dev  README.md</bash-stdout><bash-stderr></bash-stderr>")];
    expect(rowsOf(lines)).toMatchObject([
      { kind: "user", text: "! ls -alF" },
      { kind: "assistant", origin: "command", text: "```\ntotal 8\n-rw-r--r--  1 dev  README.md\n```" },
    ]);
  });

  it("shows the errors, nothing for a silent command, and keeps backticks inside the block", () => {
    expect(shown([user(1, "<bash-stdout></bash-stdout><bash-stderr>ld: no object files specified\n</bash-stderr>")])).toEqual([
      "assistant: ```\nld: no object files specified\n```",
    ]);
    expect(shown([user(1, "<bash-stdout></bash-stdout><bash-stderr></bash-stderr>")])).toEqual([]);
    expect(shown([user(1, "<bash-stdout>a\n```\nb</bash-stdout><bash-stderr></bash-stderr>")])).toEqual(["assistant: ````\na\n```\nb\n````"]);
  });

  it("keeps the end of a very long output, from the start of a line", () => {
    const output = Array.from({ length: 2_000 }, (_, index) => `line ${index}`).join("\n");
    const text = shown([user(1, `<bash-stdout>${output}</bash-stdout><bash-stderr></bash-stderr>`)])[0] ?? "";
    expect(text).toMatch(/^assistant: ```\n\.\.\.\nline \d+\n/);
    expect(text).toContain(SHELL_CUT_MARK);
    expect(text.endsWith("line 1999\n```")).toBe(true);
    expect(text.length).toBeLessThan(SHELL_OUTPUT_MAX + 50);
  });

  it("shows what a slash command printed, without colours, but not the echo of a compaction", () => {
    expect(shown([user(1, "<local-command-stdout>\u001b[2mLogin successful\u001b[22m</local-command-stdout>")])).toEqual(["system: Login successful"]);
    expect(shown([system(1, "local_command", { content: "<local-command-stdout>Turned on plan mode</local-command-stdout>" })])).toEqual(["system: Turned on plan mode"]);
    expect(shown([user(1, "<local-command-stdout>\u001b[2mCompacted (ctrl+o to see full summary)\u001b[22m</local-command-stdout>")])).toEqual([]);
    expect(shown([system(1, "local_command", { content: "<local-command-stdout></local-command-stdout>" })])).toEqual([]);
  });
});

describe("notes of Claude Code", () => {
  it.each([
    ["a recap", system(1, "away_summary", { content: "The build is green. Next: release." }), "Recap: The build is green. Next: release."],
    ["a scheduled run", system(1, "scheduled_task_fire", { content: "Running scheduled task (Dec 12 11:27am)" }), "Running scheduled task (Dec 12 11:27am)"],
    ["a warning", system(1, "informational", { content: "A hook blocked the turn", level: "warning" }), "A hook blocked the turn"],
    ["the words of a hook", attachment(1, { type: "hook_system_message", content: "Checked: no personal data" }), "Checked: no personal data"],
    ["a new goal", attachment(1, { type: "goal_status", met: false, sentinel: true, condition: "all green" }), "Goal set: all green"],
    ["an open goal", attachment(1, { type: "goal_status", met: false, condition: "all green", reason: "two tests fail" }), "Goal not met yet: two tests fail"],
    ["a reached goal", attachment(1, { type: "goal_status", met: true, condition: "all green" }), "Goal met: all green"],
  ])("shows %s", (_name, line, text) => {
    expect(rowsOf([line])).toMatchObject([{ kind: "system", text }]);
  });

  it("leaves notices, plugin state and empty lines out, and cuts a very long one", () => {
    expect(shown([system(1, "informational", { content: "Compacted while idle", level: "notice" })])).toEqual([]);
    expect(shown([system(1, "informational", { content: "", level: "info" })])).toEqual([]);
    expect(shown([system(1, "away_summary", { content: "" })])).toEqual([]);
    expect(shown([system(1, "away_summary", { content: "x".repeat(5_000) })])[0]).toHaveLength("system: ".length + NOTE_TEXT_MAX);
  });

  it("keeps the order of the chat", () => {
    const lines = [user(1, "go"), assistant(2, [{ type: "text", text: "done" }]), system(3, "away_summary", { content: "All done." }), user(4, "thanks")];
    expect(shown(lines)).toEqual(["user: go", "assistant: done", "system: Recap: All done.", "user: thanks"]);
  });
});
