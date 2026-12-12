import { z } from "zod";
import type { QuestionPart } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";

export const SUMMARY_MAX_LENGTH = 200;
const ELLIPSIS = "...";
// Claude Code's tool names, in one place for every permission file: a renamed tool is changed here once.
export const MCP_PREFIX = "mcp";
export const MCP_SEPARATOR = "__";
const MCP_MIN_PARTS = 3;
export const ASK_USER_QUESTION = "AskUserQuestion";
export const BASH = "Bash";
export const WEB_FETCH = "WebFetch";
export const EDIT_TOOLS: readonly string[] = ["Edit", "Write", "MultiEdit", "NotebookEdit"];

/** True for a tool of an MCP server: "mcp__<server>__<tool>". */
export function isMcpTool(toolName: string): boolean {
  return toolName.startsWith(`${MCP_PREFIX}${MCP_SEPARATOR}`);
}

export const DESTRUCTIVE_PATTERNS = {
  rm: /\brm\s+(?:\S+\s+)*?(?:-[a-zA-Z]*[rRf][a-zA-Z]*|--recursive|--force)(?:\s|$)/,
  sudo: /\bsudo\b/,
  gitForcePush: /\bgit\s+push\b[^|;&]*\s(?:--force(?:-with-lease)?|-f)(?:[\s=]|$)/,
  gitResetHard: /\bgit\s+reset\b[^|;&]*--hard\b/,
  gitCleanForce: /\bgit\s+clean\b[^|;&]*\s-[a-zA-Z]*f/,
  mkfs: /(?:^|[\s;&|])mkfs(?:\.\w+)?(?:\s|$)/,
  dd: /\bdd\b[^|;&]*\bof=/,
  recursiveOwnership: /\b(?:chmod|chown)\s+(?:\S+\s+)*?(?:-[a-zA-Z]*R[a-zA-Z]*|--recursive)(?:\s|$)/,
  kill9: /\bkill\s+(?:\S+\s+)*?-(?:9|KILL|SIGKILL)(?:\s|$)/,
  dropSql: /\bdrop\s+(?:table|database)\b/i,
  truncate: /(?:^|[\s;&|])truncate(?:\s|$)/,
  pipeToShell: /\b(?:curl|wget)\b[^|]*\|\s*(?:sudo\s+)?(?:sh|bash)\b/,
} as const satisfies Record<string, RegExp>;

const questionSchema = z.looseObject({
  question: z.string().min(1),
  options: z.array(z.looseObject({ label: z.string().min(1), description: z.string().optional(), preview: z.string().optional() })),
  multiSelect: z.boolean().optional(),
  header: z.string().optional(),
});

const askUserQuestionSchema = z.looseObject({
  questions: z.tuple([questionSchema], questionSchema),
});

export type { QuestionPart };

/** `questions`: the tool input as Claude Code sent it. `parts`: every question in the contract shape; `text` and `options` are the first one. */
export type ParsedAskUserQuestion = {
  questions: unknown[];
  parts: QuestionPart[];
  text: string;
  options: string[];
};

export const EXIT_PLAN_MODE = "ExitPlanMode";
export const PLAN_TITLE = "Ready to code?";
const HEADING_MARKS = /^#+\s*/;

export type RequestDescription =
  | { kind: "permission"; title: string; summary: string; destructive: boolean; plan?: string }
  | { kind: "question"; text: string; options: string[]; questions: QuestionPart[] };

/** A key only when the text says something: an empty description or preview is no description or preview. */
const filled = <K extends string>(key: K, text: string | undefined): Partial<Record<K, string>> =>
  (text === undefined || text.trim() === "" ? {} : ({ [key]: text } as Record<K, string>));

function partOf(question: z.infer<typeof questionSchema>): QuestionPart {
  return {
    text: question.question,
    options: question.options.map((option) => option.label),
    multiSelect: question.multiSelect === true,
    ...filled("header", question.header),
    optionDetails: question.options.map((option) => ({ label: option.label, ...filled("description", option.description), ...filled("preview", option.preview) })),
  };
}

export function parseAskUserQuestion(toolInput: unknown): ParsedAskUserQuestion {
  const parsed = askUserQuestionSchema.safeParse(toolInput);
  if (!parsed.success) {
    throw new FardeskError("invalid_request", `malformed AskUserQuestion input: ${parsed.error.message}`);
  }
  const { questions } = parsed.data;
  const parts = questions.map(partOf);
  const [first] = parts as [QuestionPart, ...QuestionPart[]];
  return { questions, parts, text: first.text, options: first.options };
}

function stringField(input: unknown, key: string): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const value = (input as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

function serialize(input: unknown): string {
  if (input === undefined) return "";
  return JSON.stringify(input);
}

/** At most SUMMARY_MAX_LENGTH characters of the text, then the ellipsis. */
function cut(text: string): string {
  return text.length > SUMMARY_MAX_LENGTH ? `${text.slice(0, SUMMARY_MAX_LENGTH)}${ELLIPSIS}` : text;
}

function compactJson(input: unknown): string {
  return cut(serialize(input));
}

type PermissionDescription = Extract<RequestDescription, { kind: "permission" }>;

function permission(title: string, summary: string | undefined, input: unknown): PermissionDescription {
  return { kind: "permission", title, summary: summary ?? compactJson(input), destructive: false };
}

function describeBash(input: unknown): PermissionDescription {
  const command = stringField(input, "command");
  const destructive = command !== undefined && Object.values(DESTRUCTIVE_PATTERNS).some((p) => p.test(command));
  return { ...permission("Allow command?", command, input), destructive };
}

function describeMcp(toolName: string, input: unknown): RequestDescription | null {
  const parts = toolName.split(MCP_SEPARATOR);
  const [prefix, server] = parts;
  if (prefix !== MCP_PREFIX || parts.length < MCP_MIN_PARTS) return null;
  return permission(`Allow ${parts.slice(2).join(MCP_SEPARATOR)}?`, server, input);
}

function firstLine(text: string): string {
  const line = text.split("\n").map((l) => l.trim()).find((l) => l !== "") ?? "";
  return cut(line.replace(HEADING_MARKS, ""));
}

/** The plan request of ExitPlanMode: the whole plan travels in `plan`, the summary is only its first line. Null when the input holds no plan text. */
function describePlan(input: unknown): PermissionDescription | null {
  const plan = stringField(input, "plan");
  if (plan === undefined || plan.trim() === "") return null;
  return { ...permission(PLAN_TITLE, firstLine(plan), input), plan };
}

export function describeRequest(toolName: string, toolInput: unknown): RequestDescription {
  if (toolName === EXIT_PLAN_MODE) {
    const planRequest = describePlan(toolInput);
    if (planRequest !== null) return planRequest;
  }
  if (toolName === ASK_USER_QUESTION) {
    const { text, options, parts } = parseAskUserQuestion(toolInput);
    return { kind: "question", text, options, questions: parts };
  }
  if (toolName === BASH) return describeBash(toolInput);
  if (EDIT_TOOLS.includes(toolName)) {
    const path = stringField(toolInput, "file_path") ?? stringField(toolInput, "notebook_path");
    return permission("Allow edit?", path, toolInput);
  }
  if (toolName === WEB_FETCH) return permission("Allow fetch?", stringField(toolInput, "url"), toolInput);
  return describeMcp(toolName, toolInput) ?? permission(`Allow ${toolName}?`, undefined, toolInput);
}
