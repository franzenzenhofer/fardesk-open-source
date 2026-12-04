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

import { CHAT_LINE, FIRST_OPTION, QUESTION, TOP_FRAME } from "./dialogScreen.js";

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
/** The dashed rule that ends the command in the dialog. */
const DASHED = /^\s*╌{8,}\s*$/u;
const FOOTER = "Esc to cancel";

const compact = (text: string): string => text.replace(/\s+/gu, "");
const outsideDialog = (line: string): boolean => CHAT_LINE.test(line) || TOP_FRAME.test(line);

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
  const lines = linesOf(screen);
  const footer = lines.findLastIndex((line) => line.trim() !== "");
  if (linesAboveScreen(screen) === 0 || !(lines[footer]?.includes(FOOTER) ?? false)) return false;
  const question = lines.findLastIndex((line) => line.includes(QUESTION));
  const firstOption = lines.findIndex((line, index) => index > question && FIRST_OPTION.test(line));
  if (question < 0 || lines[question]?.trim() !== BASH_QUESTION || firstOption < 0) return false;
  if (lines.slice(firstOption + 1).some(outsideDialog)) return false;
  const rule = lines.slice(0, question).findLastIndex((line) => DASHED.test(line));
  if (rule < 1 || lines.slice(rule + 1, question).some(outsideDialog)) return false;
  const rows = lines.slice(0, rule);
  if (!rows.every((row) => COMMAND_ROW.test(row))) return false;
  const tail = compact(rows.map((row) => row.replace(COMMAND_ROW, "")).join(""));
  const whole = compact(command);
  return tail !== "" && whole.endsWith(tail) && (tail.length >= TAIL_LENGTH || tail === whole);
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
