// What a phone answer becomes in the terminal after a request was handed off ("Still waiting at the computer").
// Only the dialog shapes below are recognised (see "Answering a handed-off request" in public/docs/DAEMON.md);
// any other shape stays text only and is answered at the computer.
import type { PermissionDecision } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import { permissionMark, planMark } from "./dialogScreen.js";
import type { PermissionMark } from "./dialogScreen.js";
import { ASK_USER_QUESTION, BASH, EDIT_TOOLS, EXIT_PLAN_MODE, WEB_FETCH, isMcpTool } from "./describe.js";
import { fileCallOf } from "./fileReach.js";
import type { FileCall } from "./fileReach.js";
import { isPlanChoice } from "./plan.js";

const MAX_NUMBERED_OPTIONS = 9;
/** Tools whose permission dialog is the plain "Do you want to proceed? 1. Yes ... No" dialog. Plan approval and others differ, so they are not typed. */
const PLAIN_DIALOG_TOOLS: readonly string[] = [BASH, ...EDIT_TOOLS, WEB_FETCH, "WebSearch", "Skill"];
const ALLOW_KEY = "1";

/**
 * `mark`: the words of the request its permission dialog shows, and how they must stand there (`match`), checked on the
 * screen before a key is typed (#240, M-1); of a plan, the first letters of the plan the "Ready to code?" dialog shows (#204).
 */
export type TerminalShape = { kind: "question"; labels: string[] } | ({ kind: "permission" } & PermissionMark & PermissionCommand) | { kind: "plan"; mark: string };

/** What proves a dialog cut at its top by its end: a Bash request's whole command (#255, screenReach.ts), a file's content (#579, fileReach.ts). */
type PermissionCommand = { command?: string; file?: FileCall };

/** Where the session's terminal can be typed into; "none" when it cannot. */
export type TerminalReach = "pane" | "ghostty" | "none";

/** `text`: typed (a Ghostty terminal also gets Enter); `select`: one number key alone, Enter only when the dialog stays open. */
export type TerminalKey = { kind: "text"; text: string } | { kind: "select"; digit: string } | { kind: "escape" };

type QuestionInput = { questions?: unknown };
type QuestionEntry = { multiSelect?: unknown; options?: unknown };

function singleChoiceLabels(toolInput: unknown): string[] | null {
  const { questions } = (toolInput ?? {}) as QuestionInput;
  if (!Array.isArray(questions) || questions.length !== 1) return null;
  const [entry] = questions as QuestionEntry[];
  if (entry?.multiSelect === true || !Array.isArray(entry?.options)) return null;
  const labels = (entry.options as { label?: unknown }[]).map((option) => option.label);
  const unique = new Set(labels);
  const valid = labels.every((label): label is string => typeof label === "string" && label !== "");
  return valid && unique.size === labels.length && labels.length > 0 && labels.length <= MAX_NUMBERED_OPTIONS ? labels : null;
}

/** The recognised dialog shape of a request, or null. */
export function terminalShapeOf(toolName: string, toolInput: unknown): TerminalShape | null {
  if (toolName === ASK_USER_QUESTION) {
    const labels = singleChoiceLabels(toolInput);
    return labels === null ? null : { kind: "question", labels };
  }
  if (toolName === EXIT_PLAN_MODE) {
    const plan = (toolInput as { plan?: unknown } | null)?.plan;
    const mark = typeof plan === "string" ? planMark(plan) : "";
    return mark === "" ? null : { kind: "plan", mark };
  }
  if (!PLAIN_DIALOG_TOOLS.includes(toolName) && !isMcpTool(toolName)) return null;
  const permission = permissionMark(toolName, toolInput);
  if (permission.mark === "") return null;
  const command = toolName === BASH ? (toolInput as { command?: unknown } | null)?.command : undefined;
  const file = fileCallOf(toolName, toolInput);
  return { kind: "permission", ...permission, ...(typeof command === "string" ? { command } : {}), ...(file === null ? {} : { file }) };
}

/**
 * A recognised dialog can be typed into a tmux pane or a Ghostty terminal (a permission there since #240). A plan only
 * when its dialog was read on the screen and offers a choice it knows (`planOffered`, #204).
 */
export function canType(shape: TerminalShape | null, reach: TerminalReach, planOffered: readonly string[] = []): boolean {
  if (shape === null || reach === "none") return false;
  return shape.kind !== "plan" || planOffered.length > 0;
}

/** The option's number alone: in Claude Code 2.1 it answers and closes the question dialog (L-2, read on a live session). */
export function questionKey(shape: Extract<TerminalShape, { kind: "question" }>, option: string): TerminalKey {
  const index = shape.labels.indexOf(option);
  if (index < 0) throw new FardeskError("invalid_request", `option "${option}" is not one of: ${shape.labels.join(", ")}`);
  return { kind: "select", digit: String(index + 1) };
}

export function permissionKey(decision: PermissionDecision): TerminalKey {
  if (decision === "allow_always") {
    throw new FardeskError("conflict", "Always allow is not possible from the phone. Choose Allow or Deny, or answer at the computer.");
  }
  if (isPlanChoice(decision)) throw new FardeskError("invalid_request", `${decision} is only for a plan request (ExitPlanMode)`);
  return decision === "allow" ? { kind: "select", digit: ALLOW_KEY } : { kind: "escape" };
}
