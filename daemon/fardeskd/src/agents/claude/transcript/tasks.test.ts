import { describe, expect, it } from "vitest";
import { assistant, toolResult, toolUse, user } from "../../../../test/support/transcriptLines.js";
import type { TranscriptLine } from "./lineTypes.js";
import type { TaskItem } from "./tasks.js";
import { MAX_SUBJECT_CHARS, MAX_TASKS, foldTasks, isTaskStatus, normaliseTasks, taskOf } from "./tasks.js";

function create(second: number, id: string, subject: string, extra: Record<string, unknown> = {}): TranscriptLine[] {
  const call = `toolu_create_${second}`;
  return [
    toolUse(second, call, "TaskCreate", { subject, description: "details", ...extra }),
    toolResult(second + 1, call, `Task #${id} created successfully: ${subject}`, { line: { toolUseResult: { task: { id, subject } } } }),
  ];
}

const updateTask = (second: number, input: Record<string, unknown>): TranscriptLine => toolUse(second, `toolu_update_${second}`, "TaskUpdate", input);

describe("foldTasks", () => {
  it("is null when the main thread used no task tool", () => {
    expect(foldTasks([user(1, "hello"), assistant(2, [{ type: "text", text: "hi" }])])).toBeNull();
  });

  it("builds the list from TaskCreate results and TaskUpdate calls, in id order", () => {
    const lines = [
      ...create(1, "1", "Write the parser", { activeForm: "Writing the parser" }),
      ...create(3, "2", "Run the tests"),
      updateTask(5, { taskId: "1", status: "completed" }),
      updateTask(6, { taskId: "2", status: "in_progress", subject: "Run all tests" }),
    ];
    expect(foldTasks(lines)).toEqual([
      { id: "1", subject: "Write the parser", status: "completed", activeForm: "Writing the parser" },
      { id: "2", subject: "Run all tests", status: "in_progress" },
    ]);
  });

  it("takes the id from the result text when the structured result is missing", () => {
    const call = "toolu_text";
    const lines = [toolUse(1, call, "TaskCreate", { subject: "Only text" }), toolResult(2, call, "Task #7 created successfully: Only text")];
    expect(foldTasks(lines)).toEqual([{ id: "7", subject: "Only text", status: "pending" }]);
  });

  it("ignores a create result without an id and a create without a subject", () => {
    const lines = [
      toolUse(1, "a", "TaskCreate", { subject: "No id" }),
      toolResult(2, "a", "something else"),
      toolUse(3, "b", "TaskCreate", { description: "no subject" }),
      toolResult(4, "b", "Task #3 created", { line: { toolUseResult: { task: { id: "3" } } } }),
      user(5, [{ type: "text", text: "a user line without results" }]),
    ];
    expect(foldTasks(lines)).toBeNull();
  });

  it("removes a deleted task and ignores an update of an unknown task or without an id", () => {
    const lines = [
      ...create(1, "1", "One"),
      ...create(3, "2", "Two"),
      updateTask(5, { taskId: "1", status: "deleted" }),
      updateTask(6, { taskId: "99", status: "completed" }),
      updateTask(7, { status: "completed" }),
      updateTask(8, { taskId: "2", status: "bogus", activeForm: "Doing two" }),
    ];
    expect(foldTasks(lines)).toEqual([{ id: "2", subject: "Two", status: "pending", activeForm: "Doing two" }]);
  });

  it("lets a TaskList result replace the list and keeps a known activeForm the snapshot lacks", () => {
    const listed = [
      { id: "2", subject: "Two", status: "in_progress", blockedBy: [] },
      { id: "3", subject: "Three", status: "pending", activeForm: "Doing three" },
      { id: "", subject: "Broken", status: "pending" },
      "not a task",
    ];
    const lines = [
      ...create(1, "1", "One"),
      ...create(3, "2", "Two", { activeForm: "Doing two" }),
      toolUse(5, "list", "TaskList", {}),
      toolResult(6, "list", "#2 [in_progress] Two", { line: { toolUseResult: { tasks: listed } } }),
    ];
    expect(foldTasks(lines)).toEqual([
      { id: "2", subject: "Two", status: "in_progress", activeForm: "Doing two" },
      { id: "3", subject: "Three", status: "pending", activeForm: "Doing three" },
    ]);
  });

  it("answers an empty list when TaskList says there is nothing", () => {
    const lines = [...create(1, "1", "One"), toolUse(3, "list", "TaskList", {}), toolResult(4, "list", "No tasks found", { line: { toolUseResult: { tasks: [] } } })];
    expect(foldTasks(lines)).toEqual([]);
  });

  it("treats a TaskList without a list as empty", () => {
    const lines = [toolUse(1, "list", "TaskList", {}), toolResult(2, "list", "No tasks found")];
    expect(foldTasks(lines)).toEqual([]);
  });

  it("ignores task tools of sidechains' absence: only the lines it is given count", () => {
    expect(foldTasks([updateTask(1, { taskId: "1", status: "completed" })])).toEqual([]);
  });
});

describe("normaliseTasks", () => {
  it("sorts numeric ids as numbers and other ids as text", () => {
    const item = (id: string): TaskItem => ({ id, subject: `s${id}`, status: "pending" });
    expect(normaliseTasks([item("10"), item("9"), item("b"), item("a")]).map((task) => task.id)).toEqual(["9", "10", "a", "b"]);
  });

  it("keeps at most 50 items and cuts long subjects and active forms", () => {
    const long = "x".repeat(MAX_SUBJECT_CHARS + 50);
    const many = Array.from({ length: MAX_TASKS + 5 }, (_, index) => ({ id: String(index + 1), subject: long, status: "pending" as const, activeForm: long }));
    const result = normaliseTasks(many);
    expect(result).toHaveLength(MAX_TASKS);
    expect(result[0]?.subject).toHaveLength(MAX_SUBJECT_CHARS);
    expect(result[0]?.subject.endsWith("…")).toBe(true);
    expect(result[0]?.activeForm).toHaveLength(MAX_SUBJECT_CHARS);
  });
});

describe("taskOf and isTaskStatus", () => {
  it("accepts a task with or without activeForm", () => {
    expect(taskOf({ id: "1", subject: "A", status: "pending", activeForm: "  " })).toEqual({ id: "1", subject: "A", status: "pending" });
    expect(taskOf({ id: "1", subject: "A", status: "completed", activeForm: "Doing A" })).toEqual({ id: "1", subject: "A", status: "completed", activeForm: "Doing A" });
  });

  it("refuses anything else", () => {
    for (const value of [null, "x", [], {}, { id: "1", subject: "A" }, { id: "1", subject: "A", status: "deleted" }, { id: 1, subject: "A", status: "pending" }]) {
      expect(taskOf(value)).toBeNull();
    }
    expect(isTaskStatus("in_progress")).toBe(true);
    expect(isTaskStatus(3)).toBe(false);
  });
});
