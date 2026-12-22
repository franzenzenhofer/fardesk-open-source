// A dialog of Claude Code that no request describes, read from the chat's terminal (#255, feature "screen-dialogs").
// Claude Code shows some dialogs without a hook: a notice at start, a picker the user opened, an offer about a mode. The
// chat then waits ("dialog open") and the phone had nothing to show. The phone gets the dialog's own words; a numbered
// choice is typed only after a fresh read shows the very same words (`id`, compared whole; never a key typed blind).
//
// What counts as a dialog (Claude Code 2.1.334, read on live sessions; test/fixtures/screens/dialog-*.txt): the last thing
// on the screen is a footer ("Esc to cancel", "Enter to confirm", ...) below a top rule ("────", or "▔▔▔▔" in the
// fullscreen renderer), with no line of the chat between them. Its choices are the lines "N. words", numbered 1, 2, 3 ...
// in order, one of them marked "❯" (the selected one). Options without numbers ("❯ No, exit", "Yes, I trust this folder")
// are choices when Enter confirms the pointed one: they are counted from the top, and chosen by moving the pointer
// (service/pointerKeys.ts). A dialog too long to show whole has words without choices: answered at the computer.
import { createHash } from "node:crypto";
import { CANCEL_FOOTER, CHAT_LINE } from "./dialogScreen.js";

/** A dialog longer than this is shown cut and offers no choices: the phone must see all of it before a key is typed. */
export const MAX_DIALOG_CHARS = 3000;
const MAX_CHOICES = 9;
const TOP_RULE = /^\s*╭?[─▔]{8,}╮?\s*$/u;
/** Claude Code writes its footers with a capital letter or, since 2.1.340, in lower case. */
const ENTER_FOOTER = /Enter to (confirm|select|save)/iu;
const CHOICE = /^\s*(❯\s*)?([1-9])\.\s+(\S.*?)\s*$/u;
const POINTER = "❯";
const CONFIRM_FOOTER = /Enter to confirm/iu;
/** The pointed option of a list without numbers. */
const POINTED = /^(\s*)❯ (?![1-9]\.\s)(\S.*?)\s*$/u;
/** Between the pointer and its option: one sign and one space. */
const POINTER_WIDTH = 2;

export type ScreenChoice = { digit: string; label: string };
export type ScreenDialog = { id: string; text: string; choices: ScreenChoice[]; cut: boolean };

const linesOf = (text: string): string[] => text.replace(/\n$/u, "").split("\n");

/** The lines without their common indent and trailing space, with runs of blank lines made one. */
function plainLines(lines: readonly string[]): string[] {
  const trimmed = lines.map((line) => line.trimEnd());
  const indents = trimmed.filter((line) => line !== "").map((line) => /^\s*/u.exec(line)?.[0].length ?? 0);
  const indent = indents.length === 0 ? 0 : Math.min(...indents);
  const out = trimmed.map((line) => line.slice(indent));
  return out.filter((line, index) => line !== "" || (index > 0 && out[index - 1] !== ""));
}

/** The numbered choices, 1 ... n in order with exactly one selected; none for anything else. */
function choicesOf(lines: readonly string[]): ScreenChoice[] {
  const numbered = lines.flatMap((line) => {
    const match = CHOICE.exec(line);
    return match === null ? [] : [{ selected: match[1] !== undefined, digit: match[2] ?? "", label: (match[3] ?? "").replace(/\s+/gu, " ") }];
  });
  const inOrder = numbered.every((choice, index) => choice.digit === String(index + 1));
  const selected = numbered.filter((choice) => choice.selected).length;
  if (numbered.length === 0 || numbered.length > MAX_CHOICES || !inOrder || selected !== 1) return [];
  return numbered.map(({ digit, label }) => ({ digit, label }));
}

/** The rows of a list without numbers: the lines right above and below the pointed one that start where it does. */
function pointedRows(lines: readonly string[]): { from: number; labels: string[]; pointed: number } | null {
  const pointers = lines.flatMap((line, index) => (POINTED.test(line) ? [index] : []));
  const [at] = pointers;
  if (at === undefined || pointers.length !== 1 || !lines.some((line) => CONFIRM_FOOTER.test(line))) return null;
  const column = (POINTED.exec(lines[at] ?? "")?.[1]?.length ?? 0) + POINTER_WIDTH;
  const isRow = (line: string | undefined): boolean => line !== undefined && line.trim() !== "" && /^\s*/u.exec(line)?.[0].length === column;
  let from = at;
  while (isRow(lines[from - 1])) from -= 1;
  let to = at;
  while (isRow(lines[to + 1])) to += 1;
  const labels = lines.slice(from, to + 1).map((line) => line.replace(POINTER, " ").trim());
  return labels.length < 2 || labels.length > MAX_CHOICES ? null : { from, labels, pointed: at - from };
}

/** The dialog's own lines at the bottom of the screen, from below its top rule to its footer; null without a dialog there. */
function dialogLines(screen: string): string[] | null {
  const lines = linesOf(screen);
  const footer = lines.findLastIndex((line) => line.trim() !== "");
  const footerLine = lines[footer] ?? "";
  if (!CANCEL_FOOTER.test(footerLine) && !ENTER_FOOTER.test(footerLine)) return null;
  const top = lines.slice(0, footer).findLastIndex((line) => TOP_RULE.test(line));
  if (top < 0) return null;
  const own = lines.slice(top + 1, footer + 1);
  return own.some((line) => CHAT_LINE.test(line)) ? null : own;
}

/** The options as choices: by their own numbers, else counted from the top; none when no option is selected. */
function offered(own: readonly string[]): ScreenChoice[] {
  if (!own.some((line) => line.includes(POINTER))) return [];
  const numbered = choicesOf(own);
  return numbered.length > 0 ? numbered : (pointedRows(own)?.labels ?? []).map((label, index) => ({ digit: String(index + 1), label }));
}

/** A dialog answered by moving its pointer and Enter. `frame`: its words without the pointer, the same wherever it stands. */
export type PointedDialog = { frame: string; labels: string[]; pointed: number };

export function pointedDialogOf(screen: string): PointedDialog | null {
  const own = dialogLines(screen);
  const rows = own === null ? null : pointedRows(own);
  if (own === null || rows === null) return null;
  return { frame: own.map((line) => line.replace(POINTER, " ").trimEnd()).join("\n"), labels: rows.labels, pointed: rows.pointed };
}

/** The dialog at the bottom of the screen, or null when the screen does not end with one. */
export function screenDialogOf(screen: string): ScreenDialog | null {
  const own = dialogLines(screen);
  if (own === null) return null;
  const whole = plainLines(own).join("\n").replace(/^\n+/u, "");
  const cut = whole.length > MAX_DIALOG_CHARS;
  const text = cut ? whole.slice(0, MAX_DIALOG_CHARS) : whole;
  return { id: createHash("sha256").update(text).digest("hex"), text, choices: cut ? [] : offered(own), cut };
}

/** What Claude Code asks before a chat exists (no state file, no transcript yet), by the words of the yes in its dialog. */
const START_QUESTIONS: ReadonlyMap<string, string> = new Map([
  ["Yes, I trust this folder", "trust this folder"],
  ["Yes, I accept", "accept Bypass Permissions mode"],
]);

/** The question of a start dialog on the screen, in a few words for the list; null for any other screen. */
export function startQuestionOf(screen: string): string | null {
  const labels = screenDialogOf(screen)?.choices.map((choice) => choice.label) ?? [];
  return labels.flatMap((label) => START_QUESTIONS.get(label) ?? [])[0] ?? null;
}
