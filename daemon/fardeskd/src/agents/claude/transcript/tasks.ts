// The tasklist of a session: what Claude Code's task tools (TaskCreate, TaskUpdate, TaskList) built up.
// Two sources, the same shape: the task files Claude Code keeps on disk (exact, read by sessions/taskFiles.ts)
// and a fold over the main-thread transcript lines (this file), which is the fallback.
import type { ContentBlock, TranscriptLine } from "./lineTypes.js";

export type TaskStatus = "pending" | "in_progress" | "completed";
export type TaskItem = { id: string; subject: string; status: TaskStatus; activeForm?: string };

/** The summary stays small: the phone shows a list, not a project plan. */
export const MAX_TASKS = 50;
export const MAX_SUBJECT_CHARS = 200;

const STATUSES: readonly string[] = ["pending", "in_progress", "completed"];
const CREATED_RESULT = /Task #(\w+) created/;
const DELETED = "deleted";

export const isTaskStatus = (value: unknown): value is TaskStatus => typeof value === "string" && STATUSES.includes(value);

const asText = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);
const asRecord = (value: unknown): Record<string, unknown> | null => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

function cut(text: string): string {
  return text.length <= MAX_SUBJECT_CHARS ? text : `${text.slice(0, MAX_SUBJECT_CHARS - 1)}…`;
}

function compareIds(a: string, b: string): number {
  const numeric = /^\d+$/.test(a) && /^\d+$/.test(b);
  return numeric ? Number(a) - Number(b) : a.localeCompare(b);
}

/** Id order, at most 50 items, every subject cut at 200 characters. */
export function normaliseTasks(items: readonly TaskItem[]): TaskItem[] {
  return items
    .toSorted((a, b) => compareIds(a.id, b.id))
    .slice(0, MAX_TASKS)
    .map((item) => ({ ...item, subject: cut(item.subject), ...(item.activeForm === undefined ? {} : { activeForm: cut(item.activeForm) }) }));
}

/** One task of a TaskList snapshot or a task file (`{ id, subject, status, activeForm? }`); null for anything else. */
export function taskOf(value: unknown): TaskItem | null {
  const record = asRecord(value);
  const id = record === null ? null : asText(record.id);
  const subject = record === null ? null : asText(record.subject);
  if (record === null || id === null || subject === null || !isTaskStatus(record.status)) return null;
  const activeForm = asText(record.activeForm);
  return { id, subject, status: record.status, ...(activeForm === null ? {} : { activeForm }) };
}

type Tasks = Map<string, TaskItem>;

function snapshot(tasks: Tasks, listed: unknown): void {
  const items = Array.isArray(listed) ? listed.flatMap((entry) => taskOf(entry) ?? []) : [];
  const before = new Map(tasks);
  tasks.clear();
  for (const item of items) {
    const known = before.get(item.id);
    tasks.set(item.id, item.activeForm === undefined && known?.activeForm !== undefined ? { ...item, activeForm: known.activeForm } : item);
  }
}

function update(tasks: Tasks, input: Record<string, unknown>): void {
  const id = asText(input.taskId);
  const task = id === null ? undefined : tasks.get(id);
  if (id === null || task === undefined) return;
  if (input.status === DELETED) {
    tasks.delete(id);
    return;
  }
  const subject = asText(input.subject);
  const activeForm = asText(input.activeForm);
  tasks.set(id, {
    ...task,
    ...(subject === null ? {} : { subject }),
    ...(activeForm === null ? {} : { activeForm }),
    ...(isTaskStatus(input.status) ? { status: input.status } : {}),
  });
}

function createdId(structured: unknown, text: string): string | null {
  const task = asRecord(asRecord(structured)?.task);
  return asText(task?.id) ?? CREATED_RESULT.exec(text)?.[1] ?? null;
}

type Fold = { tasks: Tasks; creates: Map<string, Record<string, unknown>>; listCalls: Set<string>; used: boolean };

function foldCall(state: Fold, block: Extract<ContentBlock, { type: "tool_use" }>): void {
  if (block.name === "TaskCreate") state.creates.set(block.id, block.input);
  if (block.name === "TaskList") state.listCalls.add(block.id);
  if (block.name !== "TaskUpdate") return;
  state.used = true;
  update(state.tasks, block.input);
}

function foldResult(state: Fold, block: Extract<ContentBlock, { type: "tool_result" }>, structured: unknown): void {
  const input = state.creates.get(block.toolUseId);
  const id = input === undefined ? null : createdId(structured, block.text);
  const subject = asText(input?.subject);
  if (id !== null && subject !== null) {
    state.used = true;
    const activeForm = asText(input?.activeForm);
    state.tasks.set(id, { id, subject, status: "pending", ...(activeForm === null ? {} : { activeForm }) });
  }
  if (!state.listCalls.has(block.toolUseId)) return;
  state.used = true;
  snapshot(state.tasks, asRecord(structured)?.tasks);
}

/** The list the main thread built, or null when it used no task tool (an emptied list is `[]`). */
export function foldTasks(lines: readonly TranscriptLine[]): TaskItem[] | null {
  const state: Fold = { tasks: new Map(), creates: new Map(), listCalls: new Set(), used: false };
  for (const line of lines) {
    if (line.type === "assistant") {
      for (const block of line.blocks) if (block.type === "tool_use") foldCall(state, block);
    } else if (line.type === "user" && (state.creates.size > 0 || state.listCalls.size > 0)) {
      // A result matters only after a TaskCreate or TaskList call: most chats never use the task tools, and this fold runs
      // on every new line of a live chat (sessions/appendCost.test.ts).
      for (const block of line.blocks) if (block.type === "tool_result") foldResult(state, block, line.toolUseResult);
    }
  }
  return state.used ? normaliseTasks([...state.tasks.values()]) : null;
}
