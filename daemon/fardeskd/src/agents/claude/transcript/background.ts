// Background work a session started and has not seen finish: a Bash run_in_background, a background agent, a Monitor.
// Claude Code reports "idle" at the end of a turn even while these still run.
// A launch is read from the result of a tool that can launch one (matched by tool_use id). A task closes on ANY
// task-notification text that names it (user line of any origin, a text folded into another message, a
// queue-operation line, a queued_command attachment), never on tool output. Tasks also die silently with their process; the
// caller drops the launches that predate the current process (see countOpenBackgroundTasks).
import type { TranscriptLine } from "./lineTypes.js";

/**
 * What runs the task: a "shell" (Bash run_in_background, Monitor) is a child shell process of the Claude process, so a
 * task that ended without a notification can be told by the missing child; an "agent" runs inside the Claude process.
 */
export type BackgroundKind = "shell" | "agent";
export type BackgroundLaunch = { launchedAt: number; kind: BackgroundKind };

type LaunchPattern = { pattern: RegExp; kind: BackgroundKind };
const BASH_LAUNCH: LaunchPattern = { pattern: /Command running in background with ID: ([\w-]+)/, kind: "shell" };
const AGENT_LAUNCH: LaunchPattern = { pattern: /Async agent launched successfully[\s\S]*?agentId: ([\w-]+)/, kind: "agent" };
const MONITOR_LAUNCH: LaunchPattern = { pattern: /Monitor started \(task ([\w-]+)/, kind: "shell" };
/** The tools whose result can say a task was launched, and the sentence each one uses; any other tool's output is just text. */
const LAUNCHING_TOOLS: ReadonlyMap<string, readonly LaunchPattern[]> = new Map([
  ["Bash", [BASH_LAUNCH]],
  ["Agent", [AGENT_LAUNCH]],
  ["Task", [AGENT_LAUNCH]],
  ["Monitor", [MONITOR_LAUNCH]],
]);
const NOTIFIED_TASK = /<task-notification>[\s\S]*?<task-id>([\w-]+)<\/task-id>/g;

function launchedIds(text: string, toolName: string | undefined): { id: string; kind: BackgroundKind }[] {
  const patterns = toolName === undefined ? undefined : LAUNCHING_TOOLS.get(toolName);
  return (patterns ?? []).flatMap(({ pattern, kind }) => {
    const id = pattern.exec(text)?.[1];
    return id === undefined ? [] : [{ id, kind }];
  });
}

function notifiedIds(text: string): string[] {
  if (!text.includes("<task-notification>")) return [];
  return [...text.matchAll(NOTIFIED_TASK)].map((match) => String(match[1]));
}

/** What one line says about background tasks, in the order it says it: a notification closes, a launch opens. */
type TaskEvent = { id: string; launch: BackgroundLaunch | null };
const NO_EVENTS: readonly TaskEvent[] = [];

/** Which tool made each call so far (tool_use id to tool name): a result is a launch only when its own tool can launch. */
type ToolNames = Map<string, string>;

function eventsOf(line: TranscriptLine, toolNames: ToolNames): readonly TaskEvent[] {
  // Side threads (subagents) launch and notify their own work; only the main thread's tasks count.
  if ("isSidechain" in line && line.isSidechain) return NO_EVENTS;
  if (line.type === "assistant") {
    for (const block of line.blocks) if (block.type === "tool_use") toolNames.set(block.id, block.name);
    return NO_EVENTS;
  }
  if (line.type === "task-notice") return notifiedIds(line.text).map((id) => ({ id, launch: null }));
  if (line.type !== "user") return NO_EVENTS;
  const events: TaskEvent[] = [];
  for (const block of line.blocks) {
    // Claude Code writes a notification as message text (or a queue line, above); the output of a tool is never one.
    if (block.type === "text") for (const id of notifiedIds(block.text)) events.push({ id, launch: null });
    if (block.type !== "tool_result") continue;
    for (const { id, kind } of launchedIds(block.text, toolNames.get(block.toolUseId))) events.push({ id, launch: { launchedAt: Date.parse(line.timestamp), kind } });
  }
  return events.length === 0 ? NO_EVENTS : events;
}

type Fold = { upTo: number; last: TranscriptLine | undefined; open: Map<string, BackgroundLaunch>; toolNames: ToolNames };

// A live chat's summary walks all of its lines again for every new one, on the same growing array: the open tasks are
// kept per array and only the new lines are read (the append cost of a long chat stays a small share of mapping it
// whole). A shorter array, or one whose last read line changed, is read again from the start.
const folds = new WeakMap<readonly TranscriptLine[], Fold>();

function foldOf(lines: readonly TranscriptLine[]): Fold {
  const known = folds.get(lines);
  if (known !== undefined && known.upTo <= lines.length && lines[known.upTo - 1] === known.last) return known;
  const fresh: Fold = { upTo: 0, last: undefined, open: new Map(), toolNames: new Map() };
  folds.set(lines, fresh);
  return fresh;
}

/** Launch time (ms) and kind of every background task of the (main thread) lines that has no task-notification yet. */
export function openBackgroundLaunches(lines: readonly TranscriptLine[]): BackgroundLaunch[] {
  const fold = foldOf(lines);
  for (let index = fold.upTo; index < lines.length; index += 1) {
    const line = lines[index] as TranscriptLine;
    for (const event of eventsOf(line, fold.toolNames)) {
      if (event.launch === null) fold.open.delete(event.id);
      else fold.open.set(event.id, event.launch);
    }
  }
  fold.upTo = lines.length;
  fold.last = lines.at(-1);
  return [...fold.open.values()];
}

/**
 * How many launches are still open, counting only those made at or after `processStartedAtMs` (the start of the
 * Claude process that now runs the session): a task cannot outlive its process. null = process start unknown.
 */
export function countOpenBackgroundTasks(lines: readonly TranscriptLine[], processStartedAtMs: number | null = null): number {
  return countLaunchesSince(openBackgroundLaunches(lines), processStartedAtMs);
}

export function countLaunchesSince(launches: readonly BackgroundLaunch[], processStartedAtMs: number | null): number {
  return launchesSince(launches, processStartedAtMs).length;
}

function launchesSince(launches: readonly BackgroundLaunch[], processStartedAtMs: number | null): readonly BackgroundLaunch[] {
  if (processStartedAtMs === null) return launches;
  return launches.filter((launch) => launch.launchedAt >= processStartedAtMs);
}

/**
 * The background jobs a session really has: the open launches of the running process, where the shell jobs (a Bash
 * run_in_background, a Monitor) are capped by the child shell processes the Claude process has now. A shell job that
 * ended without a notification (stopped at teardown or by TaskStop) leaves no marker, but its child shell is gone.
 * Agents run inside the Claude process and are never capped. `shellChildren` null = process table not read yet: no cap.
 */
export function countBackgroundJobs(launches: readonly BackgroundLaunch[], processStartedAtMs: number | null, shellChildren: number | null): number {
  const open = launchesSince(launches, processStartedAtMs);
  const shells = open.filter((launch) => launch.kind === "shell").length;
  return open.length - shells + (shellChildren === null ? shells : Math.min(shells, shellChildren));
}
