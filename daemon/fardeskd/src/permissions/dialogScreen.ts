// Before a phone answer is typed into a permission dialog at the computer, the terminal's screen is read and checked:
// the dialog Claude Code draws for exactly this request must be on it (#240). Never type into a terminal blind.
//
// Claude Code's permission dialog (2.1.333; test/fixtures/screens/plan-approved-write-asks.txt and
// question-answered-permission-open.txt): a rule across the terminal on top, what it is about (the title "Bash command",
// "Create file", "Edit file" ..., the command or the file's path relative to the chat's folder, the description, a
// diff), then a line that starts the question "Do you want to ..." (proceed, make this edit to <file>, create <file>,
// allow Claude to fetch this content), then the numbered options, the first of them "1. Yes". An older layout drew a
// box ("╭───╮") instead of the rule.
//
// Only the dialog's own lines count, from its top frame to its question (M-1, security review of 2026-12-01): the
// tool-call line, the prose and an older dialog above it can hold the words of another request. A dialog taller than
// the terminal is read with the lines above the screen that it reaches into (screenReach.ts, #254).

import { basename, isAbsolute, relative } from "node:path";
import type { PlanChoice } from "../contract/schema.js";
import { toolDialogShown, toolMark } from "./toolDialog.js";
import type { ToolMark } from "./toolDialog.js";

export const QUESTION = "Do you want to";
export const FIRST_OPTION = /\b1\.\s+Yes\b/;
/** Claude Code's cancel footer changed capitalization in 2.1.341. */
export const CANCEL_FOOTER = /Esc to cancel/i;
/** The top of a permission dialog: the rule across the terminal, or the top of a box. Without it nothing is sure. */
export const TOP_FRAME = /^\s*╭?─{8,}╮?\s*$/;
/** How many lines a file's path may wrap over in a narrow terminal. */
const MAX_PATH_LINES = 8;
/**
 * How much of the first line of a command must be on the screen. Long enough to tell two commands of one project
 * apart: 30 characters were often only the shared `cd <project> &&` (security review of 2026-12-01). A wrapped line
 * still matches, because white space is taken out before the comparison.
 */
export const MARK_LENGTH = 120;

/**
 * How a request's mark must stand in its dialog. `url`: the address whole on lines of its own (WebFetch). `skill`,
 * `search`, `mcp`: the dialog's lines compared one by one (toolDialog.ts). `line`: a line of the dialog is it, or starts with it when it was cut at
 * `MARK_LENGTH` (a command; a command that merely contains it, or goes on after it, is another one). `path`:
 * the file's whole path on lines of its own, as Claude Code shows it, in a dialog whose question names the file
 * (Edit, Write, MultiEdit, NotebookEdit).
 */
export type PermissionMark = { mark: string; match: "line" } | { mark: string; match: "path" } | { mark: string; match: "url" } | ToolMark;

/** Without any white space: a line the terminal wrapped, or Claude Code indented, still reads the same. */
const compact = (text: string): string => text.replace(/\s+/g, "");
/** Without white space and frame signs (box drawing): a wrapped, indented or framed line reads the same. */
const plain = (text: string): string => text.replace(/[\s─-╿]/g, "");

/** The permission dialog open now: its lines above the question as drawn, its own lines (top frame to question, `plain`), and its question's words. */
type OpenDialog = { lines: string[]; own: string[]; question: string };

/** A line of the chat, never of a dialog: Claude's message or tool call ("⏺"), a tool's result ("⎿"). */
export const CHAT_LINE = /^\s*[⏺⎿]/u;

/**
 * The last "Do you want to" line with "1. Yes" below it and the dialog's top frame above it; null otherwise. The dialog
 * must be the open one: no chat line between its frame and its question, and below its first option no chat line and
 * no rule (the prompt box): words a command printed into the chat, or a dialog that was answered, are not open (#254).
 */
function openDialog(screen: string): OpenDialog | null {
  const lines = screen.split("\n");
  const question = lines.findLastIndex((line) => line.includes(QUESTION));
  if (question < 0) return null;
  const firstOption = lines.findIndex((line, index) => index > question && FIRST_OPTION.test(line));
  const top = lines.slice(0, question).findLastIndex((line) => TOP_FRAME.test(line));
  if (firstOption < 0 || top < 0) return null;
  if (lines.slice(top + 1, question).some((line) => CHAT_LINE.test(line))) return null;
  if (lines.slice(firstOption + 1).some((line) => CHAT_LINE.test(line) || TOP_FRAME.test(line))) return null;
  return { lines: lines.slice(top + 1, question), own: lines.slice(top + 1, question + 1).map(plain), question: plain(lines.slice(question, firstOption).join("")) };
}

/** A line starts with `mark`, which may wrap over the lines below it. */
const startsALine = (own: string[], mark: string): boolean => own.some((_, index) => own.slice(index).join("").startsWith(mark));

/** `path` fills one line, or a few lines it wrapped over, whole: not a part of a longer path. */
const standsWhole = (own: string[], path: string): boolean =>
  own.some((_, index) => own.slice(index, index + MAX_PATH_LINES).some((_line, last) => own.slice(index, index + last + 1).join("") === path));

/** A command's first line shorter than `MARK_LENGTH` is the whole line, so it must end where its line ends (DPA-5); a cut one can only be the start. */
const commandShown = (own: string[], mark: string, whole: boolean): boolean => (whole ? standsWhole(own, mark) : startsALine(own, mark));

/** How a dialog shows a file's path: relative to the chat's folder (Claude Code 2.1), or whole. Unknown folder: whole only. */
function shownPaths(path: string, cwd: string): string[] {
  const fromFolder = cwd !== "" && isAbsolute(cwd) && isAbsolute(path) ? relative(cwd, path) : "";
  return [path, fromFolder].map(plain).filter((form) => form !== "");
}

/** WebFetch's dialog shows the address alone or after "url: ". */
const addressShown = (own: string[], url: string): boolean => [url, `url:${url}`].some((line) => standsWhole(own, line));

/** A file's dialog names the file in its question ("make this edit to main.ts?", "create tea.txt?"); a command's does not. */
function fileShown(dialog: OpenDialog, path: string, cwd: string): boolean {
  if (!dialog.question.includes(plain(basename(path)))) return false;
  return shownPaths(path, cwd).some((form) => standsWhole(dialog.own, form));
}

/**
 * True when the screen shows the open permission dialog of exactly this request (`permissionMark`): the last
 * "Do you want to" line with "1. Yes" below it, the dialog's top frame above it, and the mark between the two as its
 * `match` says. `cwd`: the chat's folder, which Claude Code shows a file's path relative to.
 */
export function permissionDialogShown(screen: string, wanted: PermissionMark, cwd = ""): boolean {
  const dialog = openDialog(screen);
  const mark = plain(wanted.mark);
  if (dialog === null || mark === "") return false;
  if (wanted.match === "line") return commandShown(dialog.own, mark, wanted.mark.length < MARK_LENGTH);
  if (wanted.match === "url") return addressShown(dialog.own, mark);
  if (wanted.match === "path") return fileShown(dialog, wanted.mark, cwd);
  return toolDialogShown(dialog.lines, wanted);
}

const EDIT_TOOLS: readonly string[] = ["Edit", "Write", "MultiEdit", "NotebookEdit"];

function field(input: unknown, key: string): string {
  const value = typeof input === "object" && input !== null ? (input as Record<string, unknown>)[key] : undefined;
  return typeof value === "string" ? value : "";
}

function commandMark(command: string): string {
  const first = command.split("\n").map((line) => line.trim()).find((line) => line !== "") ?? "";
  return first.slice(0, MARK_LENGTH);
}

/**
 * The words of a request that its terminal dialog shows, and how they stand there: the start of the command, the file's
 * path, the address, or what the dialog of a search, a skill or an MCP tool lists. An empty mark when the dialog cannot
 * tell this request from another (the request is then never typed).
 */
export function permissionMark(toolName: string, toolInput: unknown): PermissionMark {
  if (toolName === "Bash") return { mark: commandMark(field(toolInput, "command")), match: "line" };
  if (EDIT_TOOLS.includes(toolName)) return { mark: field(toolInput, "file_path") || field(toolInput, "notebook_path"), match: "path" };
  if (toolName === "WebFetch") return { mark: field(toolInput, "url"), match: "url" };
  return toolMark(toolName, toolInput);
}

// Claude Code's plan dialog (2.1.333, read on a live session, #204): "Ready to code?", "Here is Claude's plan:", the plan
// as rendered Markdown between dashed lines, then "Claude has written up a plan and is ready to execute. Would you like
// to proceed?" and the numbered options, the selected one marked "❯":
//   1. Yes, and use auto mode   2. Yes, manually approve edits   3. Tell Claude what to change
// A number key alone chooses options 1 and 2; on option 3 it puts the cursor into the option, whose text then stands in
// place of "Tell Claude what to change", and Enter sends it. Other versions and settings show other first options
// ("Yes, auto-accept edits", "Yes, and switch to <mode> for this session"): an option whose words are not in
// PLAN_LABELS is never offered.

const PLAN_TITLE = "Ready to code?";
const PLAN_QUESTION = "Would you like to proceed?";
/** A numbered option below the question: its digit, its words, and whether the "❯" pointer stands before it. */
const PLAN_OPTION = /^([^\p{L}\p{N}]*?)(\d)\.\s+(.*?)\s*$/u;
const POINTER = "❯";
/** How many letters and digits of the plan's first line must stand in the dialog: the Markdown signs are not drawn. */
export const PLAN_MARK_LENGTH = 60;

/** The options as the dialog names them, and the choice each one is. */
export const PLAN_LABELS: ReadonlyMap<string, PlanChoice> = new Map([
  ["Yes, and switch to BYPASS PERMISSIONS (no further prompts) for this session", "approve_bypass"],
  ["Yes, and use auto mode", "approve_auto"],
  ["Yes, manually approve edits", "approve_manual"],
  ["Tell Claude what to change", "revise"],
]);

export type PlanOption = { digit: string; label: string; selected: boolean };

/** Only letters and digits: the dialog draws Markdown without its signs ("# ", "**", backticks) and wraps long lines. */
const lettersOf = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, "");

/** The first letters and digits of the plan's first line with text; a link counts with its words only. Empty: never typed. */
export function planMark(plan: string): string {
  const lines = plan.split("\n").map((line) => lettersOf(line.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")));
  return (lines.find((line) => line !== "") ?? "").slice(0, PLAN_MARK_LENGTH);
}

function optionOf(line: string): PlanOption | null {
  const match = PLAN_OPTION.exec(line);
  if (match === null) return null;
  const [, before = "", digit = "", label = ""] = match;
  return { digit, label, selected: before.includes(POINTER) };
}

/** The line the dialog's question ends on: a narrow terminal breaks it over two lines. */
function planQuestionLine(lines: string[]): number {
  const question = compact(PLAN_QUESTION);
  const whole = lines.findLastIndex((line) => compact(line).includes(question));
  const broken = lines.findLastIndex((line, index) => index > 0 && compact(`${lines[index - 1] ?? ""}${line}`).includes(question));
  return whole >= 0 && whole >= broken - 1 ? whole : broken;
}

/**
 * The options of the open plan dialog whose plan starts with `mark` (from `planMark`), in the dialog's order; null when
 * the screen does not show that dialog: the last "Would you like to proceed?", "Ready to code?" above it, the mark
 * between the two, and at least one numbered option below.
 */
export function planDialogOptions(screen: string, mark: string): PlanOption[] | null {
  const lines = screen.split("\n");
  const question = planQuestionLine(lines);
  if (question < 0 || mark === "") return null;
  const title = lines.slice(0, question).findLastIndex((line) => line.trim() === PLAN_TITLE);
  if (title < 0 || !lettersOf(lines.slice(title + 1, question).join("")).includes(mark)) return null;
  const options = lines.slice(question + 1).flatMap((line) => optionOf(line) ?? []);
  return options.length === 0 ? null : options;
}

/** The option of `choice`, found by its words; null when the dialog does not offer it. */
export function planOption(options: readonly PlanOption[], choice: PlanChoice): PlanOption | null {
  return options.find((option) => PLAN_LABELS.get(option.label) === choice) ?? null;
}

/** The choices the dialog offers, in its order. */
export function planChoicesShown(options: readonly PlanOption[]): PlanChoice[] {
  return options.flatMap((option) => PLAN_LABELS.get(option.label) ?? []);
}

/** The words of the plan dialog's third option while nothing is typed into it. */
export const CHANGE_LABEL = "Tell Claude what to change";
/** The line Claude Code draws right below the change field. */
const BELOW_FIELD = /^\s*shift\+tab /u;

/** The lines of the field whose first line is `at`, down to the line below it or the end of the screen. */
function fieldText(lines: string[], at: number): string {
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((line) => BELOW_FIELD.test(line) || line.trim() === "");
  return [optionOf(lines[at] ?? "")?.label ?? "", ...(end < 0 ? rest : rest.slice(0, end))].join("");
}

/**
 * True when the plan dialog that was open with `before`, its change field selected and empty, now shows the start of
 * `words` in that field. For a change so long that the plan, and in the fullscreen renderer the bottom of the dialog,
 * left the screen (Claude Code 2.1.355): the plan was proven a moment before, the other options are unchanged, and only
 * the paste puts these words there.
 */
export function changeInField(screen: string, before: readonly PlanOption[], words: string, least: number): boolean {
  const lines = screen.split("\n");
  const question = planQuestionLine(lines);
  const title = lines.slice(0, Math.max(question, 0)).findLastIndex((line) => line.trim().startsWith(PLAN_TITLE));
  const field = before.find((option) => option.selected);
  if (question < 0 || title < 0 || field?.label !== CHANGE_LABEL) return false;
  const at = lines.findIndex((line, index) => index > question && optionOf(line)?.digit === field.digit);
  if (at < 0 || optionOf(lines[at] ?? "")?.selected !== true) return false;
  const others = lines.slice(question + 1, at).flatMap((line) => optionOf(line) ?? []);
  const unchanged = others.map((option) => `${option.digit}.${option.label}`).join() === before.filter((option) => option.digit < field.digit).map((option) => `${option.digit}.${option.label}`).join();
  const typed = compact(fieldText(lines, at));
  return unchanged && typed.length >= Math.min(least, compact(words).length) && compact(words).startsWith(typed);
}
