import { z } from "zod";
import type { BrokerAnswer } from "../../../permissions/broker.js";
import { EXIT_PLAN_MODE, parseAskUserQuestion } from "../../../permissions/describe.js";
import type { QuestionPart } from "../../../permissions/describe.js";

export const DENY_MESSAGE = "Denied from Fardesk";
export const EXPIRED_MESSAGE = "No answer from Fardesk in time";
const SESSION_DESTINATION = "session";
const BASH_TOOL = "Bash";
const HOOK_EVENT_NAME = "PermissionRequest";

export type ReplyRequest = { toolName: string; toolInput: unknown; suggestions: unknown };

type PermissionRule = { toolName: string; ruleContent?: string };
export type SessionPermissionUpdate =
  | { type: "addRules"; rules: PermissionRule[]; behavior: "allow"; destination: typeof SESSION_DESTINATION }
  | { type: "setMode"; mode: "bypassPermissions" | "default" | "auto"; destination: typeof SESSION_DESTINATION };

/** What Claude is told when the user chooses "Chat about this" instead of answering a question. */
export const CHAT_MESSAGE = "The user wants to chat about this instead of choosing an option. Do not ask again now; wait for the user's next message.";
/** Follows CHAT_MESSAGE (after a space) when the user typed something with it. */
const CHAT_USER_SAYS = " The user says: ";

/** What Claude is told when the user wants the plan changed: the user's words follow. */
export const REVISE_PREFIX = "The user does not approve this plan yet and asks for changes: ";
const PLAN_MODES = { approve_bypass: "bypassPermissions", approve_manual: "default", approve_auto: "auto" } as const;

type Verdict =
  | { behavior: "allow"; updatedInput?: Record<string, unknown>; updatedPermissions?: SessionPermissionUpdate[] }
  | { behavior: "deny"; message: string };

export type SdkPermissionResult =
  | { behavior: "allow"; updatedInput: Record<string, unknown>; updatedPermissions?: SessionPermissionUpdate[] }
  | { behavior: "deny"; message: string };

const allowRulesSchema = z.looseObject({
  type: z.literal("addRules"),
  behavior: z.literal("allow"),
  rules: z.array(z.looseObject({ toolName: z.string().min(1), ruleContent: z.string().optional() })),
});

function toSessionUpdate(suggestion: unknown): SessionPermissionUpdate[] {
  const parsed = allowRulesSchema.safeParse(suggestion);
  if (!parsed.success) return [];
  const rules = parsed.data.rules.map(({ toolName, ruleContent }) =>
    ruleContent === undefined ? { toolName } : { toolName, ruleContent },
  );
  return [{ type: "addRules", rules, behavior: "allow", destination: SESSION_DESTINATION }];
}

function commandOf(toolInput: unknown): string | undefined {
  const command = (toolInput as { command?: unknown } | null)?.command;
  return typeof command === "string" ? command : undefined;
}

/** A permission rule reads `*` as a wildcard and `\` as an escape: a command holding one would not stay the exact command. (Parentheses are literal: Claude Code suggests them itself.) */
const RULE_METACHARACTERS = /[*\\]/;

/** The rule for "always allow" without a suggestion from Claude Code: a Bash rule is the exact command, never anything wider; null when it cannot be written exactly. */
function ownRule(toolName: string, toolInput: unknown): PermissionRule | null {
  if (toolName !== BASH_TOOL) return { toolName };
  const command = commandOf(toolInput);
  if (command === undefined || command.trim() === "" || RULE_METACHARACTERS.test(command)) return null;
  return { toolName, ruleContent: command };
}

export function sessionScopedPermissions(
  toolName: string,
  toolInput: unknown,
  suggestions: unknown,
): SessionPermissionUpdate[] {
  const suggested = Array.isArray(suggestions) ? suggestions.flatMap(toSessionUpdate) : [];
  if (suggested.length > 0) return suggested;
  const rule = ownRule(toolName, toolInput);
  return rule === null ? [] : [{ type: "addRules", rules: [rule], behavior: "allow", destination: SESSION_DESTINATION }];
}

type Annotation = { preview?: string; notes?: string };

/** What Claude Code's own dialog adds to an answer: the notes the user typed, and the preview of the chosen option (single choice only). */
function annotationOf(part: QuestionPart | undefined, given: string, note: string | null | undefined): Annotation {
  const preview = part?.multiSelect === true ? undefined : part?.optionDetails?.find((option) => option.label === given)?.preview;
  const notes = note === null || note === undefined || note.trim() === "" ? undefined : note;
  return { ...(preview === undefined ? {} : { preview }), ...(notes === undefined ? {} : { notes }) };
}

function annotationsOf(parts: QuestionPart[], given: string[], notes: (string | null)[] | undefined): Record<string, Annotation> {
  const entries = given.map((text, index) => [parts[index]?.text ?? "", annotationOf(parts[index], text, notes?.[index])] as const);
  return Object.fromEntries(entries.filter(([, annotation]) => Object.keys(annotation).length > 0));
}

function answeredInput(request: ReplyRequest, answer: Extract<BrokerAnswer, { state: "answered" }>): Record<string, unknown> {
  const { questions, parts } = parseAskUserQuestion(request.toolInput);
  const given = answer.answers ?? [answer.option];
  const annotations = annotationsOf(parts, given, answer.notes);
  return {
    questions,
    answers: Object.fromEntries(given.map((text, index) => [parts[index]?.text ?? "", text])),
    ...(Object.keys(annotations).length === 0 ? {} : { annotations }),
  };
}

/** Claude gets no answer: the user wants to talk first, so it must stop asking and wait for the user's next message. */
function chatVerdict(answer: Extract<BrokerAnswer, { state: "chat" }>): Verdict {
  const said = answer.message === undefined ? "" : `${CHAT_USER_SAYS}${answer.message}`;
  return { behavior: "deny", message: `${CHAT_MESSAGE}${said}` };
}

/**
 * Approving leaves plan mode in the chosen mode, like the terminal prompt; revising denies ExitPlanMode with the user's words, so Claude stays in plan mode and revises.
 * The approval carries the plan back as `updatedInput`: Claude Code 2.1 ignores a hook's allow for ExitPlanMode without it
 * and keeps its "Ready to code?" dialog open in the terminal (#204, seen with 2.1.333).
 */
function planVerdict(answer: Extract<BrokerAnswer, { state: "planned" }>, request: ReplyRequest): Verdict {
  if (answer.choice === "revise") return { behavior: "deny", message: `${REVISE_PREFIX}${answer.message}` };
  const mode = PLAN_MODES[answer.choice];
  return { behavior: "allow", updatedInput: asRecord(request.toolInput), updatedPermissions: [{ type: "setMode", mode, destination: SESSION_DESTINATION }] };
}

/** Allows this once; the session-wide rule only when one can be written without widening what is allowed. */
function allowAlways(request: ReplyRequest): Verdict {
  const updatedPermissions = sessionScopedPermissions(request.toolName, request.toolInput, request.suggestions);
  return updatedPermissions.length === 0 ? { behavior: "allow" } : { behavior: "allow", updatedPermissions };
}

function verdictFor(answer: BrokerAnswer, request: ReplyRequest): Verdict | null {
  switch (answer.state) {
    case "allowed":
      if (request.toolName === EXIT_PLAN_MODE) return { behavior: "allow", updatedInput: asRecord(request.toolInput) };
      return answer.always ? allowAlways(request) : { behavior: "allow" };
    case "denied":
      return { behavior: "deny", message: DENY_MESSAGE };
    case "planned":
      return planVerdict(answer, request);
    case "answered":
      return { behavior: "allow", updatedInput: answeredInput(request, answer) };
    case "chat":
      return chatVerdict(answer);
    case "expired":
      return null;
  }
}

export function toHookOutput(answer: BrokerAnswer, request: ReplyRequest): Record<string, unknown> | null {
  const verdict = verdictFor(answer, request);
  if (verdict === null) return null;
  return { hookSpecificOutput: { hookEventName: HOOK_EVENT_NAME, decision: verdict } };
}

function asRecord(input: unknown): Record<string, unknown> {
  return typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
}

export function toSdkResult(answer: BrokerAnswer, request: ReplyRequest): SdkPermissionResult {
  const verdict = verdictFor(answer, request);
  if (verdict === null) return { behavior: "deny", message: EXPIRED_MESSAGE };
  if (verdict.behavior === "deny") return verdict;
  return { ...verdict, updatedInput: verdict.updatedInput ?? asRecord(request.toolInput) };
}
