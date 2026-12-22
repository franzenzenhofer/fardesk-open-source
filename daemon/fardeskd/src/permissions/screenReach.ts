// A Claude Code dialog taller than the terminal (#254; 2.1.334, read on live sessions; test/fixtures/screens/*-tall-*.txt).
// Claude Code cuts nothing out of it (not the command, the file, the plan or the question): it draws the dialog whole,
// keeps its bottom on the screen and writes "↑ N more lines" right above the dialog's footer, N being the dialog's lines
// above the screen (counted from the top rule of a permission or plan dialog, from the tab line of a question). The
// classic renderer leaves those lines in the terminal's history; the fullscreen renderer (alternate screen) keeps none,
// so there the dialog's top cannot be read at all.
//
// Why reading the history keeps the proof as strict as before (M-1, security review of 2026-12-01): the history is read
// exactly as far back as Claude Code's own count says, plus one line (the rule above a question's tab line), and taken
// only when its last lines are the screen read a moment before (nothing moved in between). The dialog checks then run on
// that text as on a screen and still need the dialog's own top, the request's words between top and question, the
// question and the first option. Nothing older than the open dialog is in that text: the top of an answered dialog that
// stayed in the history, or a dialog an earlier command printed, cannot stand in for it. The count itself sits below the
// dialog's options, where the request's own text never stands; a made-up count only widens the read, and the last top
// frame above the question still decides.

import { CANCEL_FOOTER, CHAT_LINE, FIRST_OPTION, QUESTION, TOP_FRAME } from "./dialogScreen.js";
import { isOptionRow, offersExactly } from "./questionOptions.js";
import { QUESTION_TITLE } from "./questionScreen.js";
import { DASHED_RULE } from "./toolDialog.js";

const MORE_LINES = /^\s{0,2}↑ (\d+) more lines?\s*$/u;
/** A dialog that reaches further up is not read (a terminal's history rarely holds that much): it is answered at the computer. */
export const MAX_LINES_ABOVE = 5000;

const linesOf = (text: string): string[] => text.replace(/\n$/u, "").split("\n");

/** N of Claude Code's "↑ N more lines" on the line right above the last line with text (the footer); 0 when the dialog fits. */
export function linesAboveScreen(screen: string): number {
  const lines = linesOf(screen);
  const footer = lines.findLastIndex((line) => line.trim() !== "");
  const match = MORE_LINES.exec(lines[footer - 1] ?? "");
  return match === null ? 0 : Number(match[1]);
}

/** How many lines above the screen to read for the dialog on it: its count and one more; 0 when it fits or reaches too far. */
export function linesToRead(screen: string): number {
  const above = linesAboveScreen(screen);
  return above > 0 && above <= MAX_LINES_ABOVE ? above + 1 : 0;
}

/** How many signs of a command's end (white space taken out) must stand in its cut dialog, unless it shows the whole command. */
export const TAIL_LENGTH = 300;
const BASH_QUESTION = "Do you want to proceed?";
/** A row of a command in Claude Code's Bash dialog: " │ " before each line, also before a line the terminal wrapped. */
const COMMAND_ROW = /^\s?│ ?/u;

export const compact = (text: string): string => text.replace(/\s+/gu, "");
const outsideDialog = (line: string): boolean => CHAT_LINE.test(line) || TOP_FRAME.test(line);

/** A permission dialog cut at its top: the rows from the top of the screen to the dashed rule that ends what is asked about, and its question. */
export type CutDialog = { rows: string[]; question: string };

/** The open permission dialog that is taller than the screen and the last thing on it (its grounds: `tallCommandShown`); null for any other screen. */
export function cutDialog(screen: string): CutDialog | null {
  const lines = linesOf(screen);
  const footer = lines.findLastIndex((line) => line.trim() !== "");
  if (linesAboveScreen(screen) === 0 || !CANCEL_FOOTER.test(lines[footer] ?? "")) return null;
  const question = lines.findLastIndex((line) => line.includes(QUESTION));
  const firstOption = lines.findIndex((line, index) => index > question && FIRST_OPTION.test(line));
  if (question < 0 || firstOption < 0 || lines.slice(firstOption + 1).some(outsideDialog)) return null;
  const rule = lines.slice(0, question).findLastIndex((line) => DASHED_RULE.test(line));
  if (rule < 1 || lines.slice(rule + 1, question).some(outsideDialog)) return null;
  return { rows: lines.slice(0, rule), question: lines.slice(question, firstOption).join(" ").trim() };
}

/**
 * True when the screen shows the open Bash dialog of exactly `command`, cut at the top (#255): Claude Code's fullscreen
 * renderer keeps nothing above the screen, so the dialog's top frame and the command's first line cannot be read at all.
 *
 * What stands in for them, and why it is as strict as the top (reasoned in the code review of #255 against M-1):
 * - The dialog is the open one and the last thing on the screen: "Do you want to proceed?" is the last question, "1. Yes"
 *   below it, Claude Code's "↑ N more lines" right above the footer "Esc to cancel", and below the first option no
 *   line of the chat and no rule of the prompt box. Only an open dialog draws below the chat; Claude Code shows one at a
 *   time (two parallel calls: the second only after the first was answered, seen on 2.1.334).
 * - The dialog is cut: every row from the top of the screen to the dashed rule that ends the command is a command row
 *   (" │ "); no frame, no line of the chat stands there or between that rule and the question.
 * - It is this command: those rows, white space taken out, are the end of `command`, and at least TAIL_LENGTH signs of
 *   it (300, more than the 120 of the first line the top proof needs), or the whole command. A command printed by an
 *   earlier call can only stand in the chat, above an open dialog's own rows, never between them and the question.
 * Like the first line, the end of a command is the same in two commands that end alike; that is why a key is typed only
 * while this is the session's one open request (terminalAnswer.ts). Any other screen: false, nothing is typed.
 */
export function tallCommandShown(screen: string, command: string): boolean {
  const dialog = cutDialog(screen);
  if (dialog === null || dialog.question !== BASH_QUESTION) return false;
  if (!dialog.rows.every((row) => COMMAND_ROW.test(row))) return false;
  const tail = compact(dialog.rows.map((row) => row.replace(COMMAND_ROW, "")).join(""));
  const whole = compact(command);
  return tail !== "" && whole.endsWith(tail) && (tail.length >= TAIL_LENGTH || tail === whole);
}

const SELECT_FOOTER = /enter to select/iu;
/** A row of a question of several lines: "│ " before each, since 2.1.354 two columns further in. A question of one line has no frame. */
const QUESTION_ROW = /^\s{0,2}│ ?/u;
const PLAIN_ROW = /^ {2}\S/u;

/** The question on `rows`, white space taken out: the end of it that the cut left (`whole`: it must be all of it, it has no frame). */
function shownQuestion(rows: readonly string[]): { text: string; whole: boolean } | null {
  const framed = rows.every((row) => QUESTION_ROW.test(row));
  if (rows.length === 0 || (!framed && !rows.every((row) => PLAIN_ROW.test(row)))) return null;
  return { text: compact(rows.map((row) => row.replace(QUESTION_ROW, "")).join("")), whole: !framed };
}

/**
 * True when the screen shows the open question dialog of exactly `question` with the options `labels`, cut at the top
 * (#254): the counterpart of `tallCommandShown` for the fullscreen renderer, resting on the same grounds. The footer
 * with "↑ N more lines" above it is the last thing on the screen, so the first line of the screen is the dialog's own;
 * from there down to the first option stand only what the cut left of its title and rows of the question; those rows are
 * the end of this question, TAIL_LENGTH signs of it or all of it; and the options below are exactly this request's.
 */
export function tallQuestionShown(screen: string, question: string, labels: readonly string[]): boolean {
  const lines = linesOf(screen);
  const footer = lines.findLastIndex((line) => line.trim() !== "");
  const last = lines[footer] ?? "";
  if (linesAboveScreen(screen) === 0 || !SELECT_FOOTER.test(last) || !CANCEL_FOOTER.test(last)) return false;
  const top = lines.findIndex((line, index) => line.trim() !== "" && !(index === 0 && QUESTION_TITLE.test(line)));
  const firstOption = lines.findIndex(isOptionRow);
  const below = lines.slice(firstOption, footer);
  if (firstOption < top || below.some((line) => CHAT_LINE.test(line)) || !offersExactly(below, labels)) return false;
  const shown = shownQuestion(lines.slice(top, firstOption).filter((line) => line.trim() !== ""));
  const whole = compact(question);
  if (shown === null || shown.text === "") return false;
  return shown.text === whole || (!shown.whole && shown.text.length >= TAIL_LENGTH && whole.endsWith(shown.text));
}

/**
 * The screen with the lines above it that its dialog reaches into: `history` is what the terminal shows from
 * `linesToRead(screen)` lines above the screen down to its bottom. Null unless it is exactly that: the history is
 * shorter (the fullscreen renderer keeps none), or the screen changed between the two reads.
 */
export function screenWithReach(screen: string, history: string): string | null {
  const above = linesToRead(screen);
  const shown = linesOf(screen);
  const all = linesOf(history);
  if (above === 0 || all.length !== shown.length + above) return null;
  return all.slice(above).every((line, index) => line === shown[index]) ? history : null;
}
