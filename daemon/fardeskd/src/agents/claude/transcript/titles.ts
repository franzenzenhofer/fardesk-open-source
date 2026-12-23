// One human-sized title per tool call. Pure and table-driven; no backticks, no em or en dashes.
import type { ToolActivity } from "../../../contract/schema.js";
import { testSummarySuffix } from "./testSummary.js";
import { baseName, cleanForTitle, firstLine, truncate } from "../../../feed/text.js";
import { EXIT_PLAN_TOOL, isPlanDraft } from "./plans.js";
import { field } from "./toolCalls.js";
import { OWN_SERVER_NAME } from "../../ownServer.js";

export const COMMAND_TITLE_MAX = 48;
export const SUBJECT_TITLE_MAX = 60;
const MCP_PREFIX = "mcp__";
const MCP_SEPARATOR = "__";

export type TitleContext = {
  status: ToolActivity["status"];
  denied: boolean;
  output: string;
};

type Named = { name: string; input: Record<string, unknown> };

function commandOf(input: Record<string, unknown>): string {
  return truncate(cleanForTitle(firstLine(field(input, "command"))), COMMAND_TITLE_MAX);
}

function subject(value: string): string {
  return truncate(cleanForTitle(value), SUBJECT_TITLE_MAX);
}

function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).host : subject(url);
}

/** Fardesk's own tools read as words, without the server's name. */
function mcpTitle(name: string): string {
  const [server = "", ...parts] = name.slice(MCP_PREFIX.length).split(MCP_SEPARATOR);
  const tool = parts.join(MCP_SEPARATOR);
  return server === OWN_SERVER_NAME ? `${tool.slice(0, 1).toUpperCase()}${tool.slice(1).replaceAll("_", " ")}` : `${tool} (${server})`;
}

function bashTitle(input: Record<string, unknown>, context: TitleContext): string {
  const command = commandOf(input);
  if (context.status === "running") return `Running ${command}...`;
  if (context.status === "error") return `Failed ${command}`;
  return `Ran ${command}${testSummarySuffix(context.output)}`;
}

/** A failed one of these changed nothing, so it must not read as done. */
const CHANGE_TOOLS: readonly string[] = ["Edit", "MultiEdit", "Write"];
const PLAN_SUBJECT = "the plan";
/** A subagent is addressed by its id, which tells the reader nothing; a session by its name. */
const AGENT_ID = /^a[0-9a-f]{12,}$/;

/** Tools of Claude Code itself whose name says little: the input field that names their subject, and the words around it. */
const HARNESS_TITLES: Record<string, (subjectText: string) => string> = {
  EnterPlanMode: () => "Started planning",
  [EXIT_PLAN_TOOL]: () => "Showed the plan",
  Monitor: (what) => `Watching ${what}`,
  Skill: (what) => `Used the skill ${what}`,
  SendMessage: (what) => `Sent a message to ${AGENT_ID.test(what) ? "a subagent" : what}`,
  TaskCreate: (what) => `Added a task: ${what}`,
  TaskUpdate: (what) => `Updated task ${what}`,
  TaskList: () => "Looked at the task list",
  TaskStop: () => "Stopped a background task",
  TaskOutput: () => "Read the output of a background task",
  ListAgents: () => "Looked for other sessions",
  PushNotification: () => "Sent a notification",
  CronCreate: () => "Scheduled a task",
  CronDelete: () => "Removed a scheduled task",
  CronList: () => "Looked at the scheduled tasks",
  ToolSearch: () => "Loaded tools",
  Workflow: () => "Started a workflow",
};
const HARNESS_SUBJECTS: Record<string, string> = {
  Monitor: "description",
  Skill: "skill",
  SendMessage: "to",
  TaskCreate: "subject",
  TaskUpdate: "taskId",
};

function harnessSubject(name: string, input: Record<string, unknown>): string {
  const key = Object.hasOwn(HARNESS_SUBJECTS, name) ? HARNESS_SUBJECTS[name] : undefined;
  return key === undefined ? "" : subject(field(input, key));
}

/** null when the tool is not one of these, or its subject is missing: the caller falls back to the tool's name. */
function harnessTitle({ name, input }: Named): string | null {
  const title = Object.hasOwn(HARNESS_TITLES, name) ? HARNESS_TITLES[name] : undefined;
  if (title === undefined) return null;
  const what = harnessSubject(name, input);
  return what === "" && Object.hasOwn(HARNESS_SUBJECTS, name) ? null : title(what);
}

// What the call acted on: the shared noun of both the normal and the "Denied: ..." title.
export function subjectOf(call: Named): string {
  const { name, input } = call;
  if (isPlanDraft(call) || name === EXIT_PLAN_TOOL) return PLAN_SUBJECT;
  switch (name) {
    case "Bash":
      return commandOf(input);
    case "Edit":
    case "MultiEdit":
    case "Write":
    case "Read":
      return baseName(field(input, "file_path"));
    case "Grep":
    case "Glob":
      return subject(field(input, "pattern"));
    case "Agent":
      return subject(field(input, "description"));
    case "WebFetch":
      return hostOf(field(input, "url"));
    case "WebSearch":
      return subject(field(input, "query"));
    default:
      return name.startsWith(MCP_PREFIX) ? mcpTitle(name) : name;
  }
}

export function toolTitle(call: Named, context: TitleContext): string {
  if (context.denied) return `Denied: ${subjectOf(call)}`;
  const { name, input } = call;
  const what = subjectOf(call);
  if (context.status === "error" && CHANGE_TOOLS.includes(name)) return `Could not change ${what}`;
  switch (name) {
    case "Bash":
      return bashTitle(input, context);
    case "Edit":
    case "MultiEdit":
      return `Edited ${what}`;
    case "Write":
      return `Wrote ${what}`;
    case "Read":
      return `Read ${what}`;
    case "Grep":
      return `Searched for ${what}`;
    case "Glob":
      return `Listed ${what}`;
    case "Agent":
      return `Agent: ${what}`;
    case "WebFetch":
      return `Fetched ${what}`;
    case "WebSearch":
      return `Searched the web for ${what}`;
    default:
      return name.startsWith(MCP_PREFIX) ? what : (harnessTitle(call) ?? `Used ${name}`);
  }
}
