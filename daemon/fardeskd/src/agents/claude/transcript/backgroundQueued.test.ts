// Closing background tasks: queued notifications and the process boundary. Lines are built in the real shapes
// Claude Code writes (raw JSON through the real parser) with invented ids and no real text.
import { describe, expect, it } from "vitest";
import { at, parseObject, toolResult, toolUse, user } from "../../../../test/support/transcriptLines.js";
import { countLaunchesSince, countOpenBackgroundTasks } from "../../../../test/support/backgroundCounts.js";
import { openBackgroundLaunches } from "./background.js";
import { parseLine } from "./lineSchema.js";
import type { TranscriptLine } from "./lineTypes.js";
import { summarise } from "./summary.js";

const noticeText = (taskId: string, status: string): string =>
  `<task-notification>\n<task-id>${taskId}</task-id>\n<tool-use-id>toolu_x</tool-use-id>\n<status>${status}</status>\n<summary>Background command finished</summary>\n</task-notification>`;

const launch = (second: number, taskId: string): TranscriptLine[] => [
  toolUse(second, `use-${taskId}`, "Bash", { command: "sleep 1", run_in_background: true }),
  toolResult(second + 1, `use-${taskId}`, `Command running in background with ID: ${taskId}. Output is being written to: /tmp/${taskId}.output`),
];

const queueLine = (second: number, operation: string, content: string): TranscriptLine =>
  parseObject({ type: "queue-operation", operation, timestamp: at(second), sessionId: "s", content });

const attachmentNotice = (second: number, taskId: string): TranscriptLine =>
  parseObject({
    type: "attachment",
    uuid: `att-${second}`,
    timestamp: at(second),
    attachment: { type: "queued_command", prompt: noticeText(taskId, "completed"), commandMode: "task-notification" },
  });

describe("queued notifications close a task", () => {
  it("closes on enqueue, remove and the text folded into another message, without any standalone notification line", () => {
    const lines = [...launch(1, "bk1"), ...launch(3, "bk2"), ...launch(5, "bk3")];
    const queued = [
      queueLine(10, "enqueue", noticeText("bk1", "completed")),
      queueLine(11, "remove", noticeText("bk1", "completed")),
      user(12, `Please continue.\n${noticeText("bk2", "failed")}`),
      queueLine(13, "enqueue", noticeText("bk3", "completed")),
    ];
    expect(countOpenBackgroundTasks(lines)).toBe(3);
    expect(countOpenBackgroundTasks([...lines, ...queued])).toBe(0);
  });

  it("closes on a queued_command attachment of the task-notification mode, but not on a tool_result that merely embeds the text", () => {
    const lines = [...launch(1, "bk1"), ...launch(3, "bk2")];
    const embedded = [toolUse(9, "use-read", "Read", { file_path: "/work/notes.md" }), toolResult(10, "use-read", [{ type: "text", text: `ok\n${noticeText("bk2", "completed")}` }])];
    expect(countOpenBackgroundTasks([...lines, attachmentNotice(8, "bk1")])).toBe(1);
    expect(countOpenBackgroundTasks([...lines, ...embedded])).toBe(2);
  });

  it("opens a task only from the result of a tool that can launch one", () => {
    const sentence = "Command running in background with ID: phantom1. Output is being written to: /tmp/phantom1.output";
    const read = [toolUse(1, "use-read", "Read", { file_path: "/work/notes.md" }), toolResult(2, "use-read", sentence)];
    const unknownCall = [toolResult(3, "never-called", sentence)];
    expect(countOpenBackgroundTasks([...read, ...unknownCall])).toBe(0);
    expect(countOpenBackgroundTasks([...read, ...launch(5, "bk1")])).toBe(1);
  });

  it("closes several tasks named in one text, and on a user line of any origin", () => {
    const lines = [...launch(1, "bk1"), ...launch(3, "bk2")];
    const both = `${noticeText("bk1", "stopped")}\n${noticeText("bk2", "killed")}`;
    expect(countOpenBackgroundTasks([...lines, user(9, both, { origin: { kind: "human" } })])).toBe(0);
  });

  it("never goes negative when an agent notifies twice or a notice names an unknown task", () => {
    const lines = [...launch(1, "bk1"), queueLine(5, "enqueue", noticeText("bk1", "completed")), queueLine(6, "enqueue", noticeText("bk1", "completed")), queueLine(7, "enqueue", noticeText("never", "completed"))];
    expect(countOpenBackgroundTasks(lines)).toBe(0);
  });

  it("does not close a task on a queue operation that carries a plain prompt", () => {
    const raw = JSON.stringify({ type: "queue-operation", operation: "enqueue", timestamp: at(5), content: "just a prompt" });
    expect(parseLine(raw)).toBeNull();
  });
});

describe("the process boundary", () => {
  it("counts only launches made at or after the start of the running process", () => {
    const lines = [...launch(1, "old1"), ...launch(3, "old2"), ...launch(20, "new1"), ...launch(22, "new2")];
    const launches = openBackgroundLaunches(lines);
    expect(launches).toHaveLength(4);
    expect(countOpenBackgroundTasks(lines)).toBe(4);
    expect(countOpenBackgroundTasks(lines, Date.parse(at(10)))).toBe(2);
    expect(countOpenBackgroundTasks(lines, Date.parse(at(30)))).toBe(0);
    expect(countLaunchesSince(launches, null)).toBe(4);
  });

  it("still lets a notification close a task launched after the restart", () => {
    const lines = [...launch(1, "old1"), ...launch(20, "new1"), ...launch(22, "new2"), queueLine(30, "enqueue", noticeText("new1", "completed"))];
    expect(countOpenBackgroundTasks(lines, Date.parse(at(10)))).toBe(1);
  });
});

describe("a long session with many launches and restarts", () => {
  const TASKS = 40;
  const launchSecond = (task: number): number => 1 + task * 10;
  const taskId = (task: number): string => `t${task}`;
  // Every third task is never notified (its process died); the others are notified by a queued enqueue + remove
  // (no standalone line), by a folded text, or by the standalone user line of the old shape.
  const notified = (task: number): boolean => task % 3 !== 2;
  const notice = (task: number): TranscriptLine[] => {
    const second = launchSecond(task) + 5;
    const text = noticeText(taskId(task), "completed");
    if (task % 3 === 0) return [queueLine(second, "enqueue", text), queueLine(second + 1, "remove", text)];
    return [user(second, text, { origin: { kind: "task-notification" } })];
  };
  const lines = Array.from({ length: TASKS }, (_, task) => [...launch(launchSecond(task), taskId(task)), ...(notified(task) ? notice(task) : [])]).flat();
  const never = Array.from({ length: TASKS }, (_, task) => task).filter((task) => !notified(task));

  it("counts every never-notified launch when the process start is unknown", () => {
    expect(countOpenBackgroundTasks(lines)).toBe(never.length);
    expect(summarise(lines, 80)).toMatchObject({ backgroundTasks: never.length });
  });

  it.each([100, 250, 401])("counts only the never-notified launches after a restart at second %i", (restart) => {
    const expected = never.filter((task) => launchSecond(task) >= restart).length;
    expect(countOpenBackgroundTasks(lines, Date.parse(at(restart)))).toBe(expected);
    expect(countLaunchesSince(summarise(lines, 80).backgroundLaunches, Date.parse(at(restart)))).toBe(expected);
  });
});

describe("reading a live chat line by line", () => {
  it("reads only the new lines of a growing chat and starts over when the lines it read changed", () => {
    const lines: TranscriptLine[] = [user(0, "go"), ...launch(1, "aaa")];
    expect(openBackgroundLaunches(lines)).toHaveLength(1);
    lines.push(...launch(10, "bbb"));
    expect(openBackgroundLaunches(lines)).toHaveLength(2);
    lines.push(queueLine(20, "enqueue", noticeText("aaa", "completed")));
    expect(openBackgroundLaunches(lines)).toHaveLength(1);
    lines.splice(lines.length - 1, 1, user(21, "something else"));
    expect(openBackgroundLaunches(lines)).toHaveLength(2);
    lines.length = 1;
    expect(openBackgroundLaunches(lines)).toHaveLength(0);
  });

  it("does not count what a side thread launched", () => {
    const side = launch(1, "side").map((line) => ({ ...line, isSidechain: true }) as TranscriptLine);
    expect(openBackgroundLaunches([user(0, "go"), ...side])).toHaveLength(0);
  });
});
