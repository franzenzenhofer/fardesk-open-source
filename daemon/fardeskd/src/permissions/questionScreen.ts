// Before a phone answer is typed into a question dialog at the computer, or Escape is pressed there for "Chat about
// this", the terminal's screen is read and checked: the dialog of exactly this question must be on it (L-2, like #240 for
// permissions). The message of "Chat about this" is typed only when a fresh read shows the dialog gone and the prompt back.
//
// Claude Code's question dialog (AskUserQuestion, 2.1.333, read on live sessions; test/fixtures/screens/question-*.txt):
//   ──────────────────────────────                 a rule across the terminal
//    ☐ Kettle                                      the header; several questions: "←  ☐ Kettle  ☐ Snacks  ✔ Submit  →"
//   Which tea should the kettle brew ...?          a question over several lines: each line starts with "│ "
//   ❯ 1. Green tea                                 the numbered options, each with its description below
//        Light and grassy
//     2. Black tea
//     3. Type something.
//   ──────────────────────────────
//     4. Chat about this
//   Enter to select · ↑/↓ to navigate · Esc to cancel
// A number key alone answers and closes it. Escape declines the questions ("Declined to answer Claude's questions"), which
// also prints the question's words above the prompt: words alone never count, only the dialog's own frame.

import type { Activity } from "../contract/schema.js";
import { CANCEL_FOOTER } from "./dialogScreen.js";

type QuestionActivity = Extract<Activity, { kind: "question" }>;

/** What the phone's card was about: the first question's header (when it has one) and its words. */
export type QuestionMark = { header: string; question: string };

const FOOTER_SELECT = "Enter to select";
/** The tab line of the dialog: an open, answered or submit box before each header. */
const TAB_SIGNS = /[☐☒✔]/;
const RULE = /^\s*─{8,}\s*$/;
const FIRST_OPTION = /^\W*1\.\s/;
const PROMPT = "❯";
/** How much of the question must stand in the dialog: long enough to tell two questions apart, wrapped or not. */
export const QUESTION_MARK_LENGTH = 120;
/** A question shorter than this (without white space) is too weak a mark: such a question is answered at the computer. */
export const MIN_QUESTION_MARK = 10;

/** Without white space and frame signs (the "│ " of a wrapped question): a wrapped or framed line reads the same. */
const plain = (text: string): string => text.replace(/[\s─-╿]/g, "");

/** The mark of a question as its card showed it; null when it is too short to be told apart on a screen. */
export function questionMarkOf(activity: QuestionActivity): QuestionMark | null {
  const first = activity.questions?.[0];
  const question = plain(first?.text ?? activity.text).slice(0, QUESTION_MARK_LENGTH);
  return question.length < MIN_QUESTION_MARK ? null : { header: plain(first?.header ?? ""), question };
}

type Dialog = { lines: string[]; tab: number; firstOption: number; footer: number };

/** The question dialog that is the last thing on the screen, or null: its footer, its tab line and its first option. */
function openDialog(screen: string): Dialog | null {
  const lines = screen.split("\n");
  const footer = lines.findLastIndex((line) => line.includes(FOOTER_SELECT) && CANCEL_FOOTER.test(line));
  if (footer < 0 || lines.slice(footer + 1).some((line) => line.trim() !== "")) return null;
  const tab = lines.slice(0, footer).findLastIndex((line, index) => TAB_SIGNS.test(line) && RULE.test(lines[index - 1] ?? ""));
  if (tab < 0) return null;
  const firstOption = lines.findIndex((line, index) => index > tab && index < footer && FIRST_OPTION.test(line));
  return firstOption < 0 ? null : { lines, tab, firstOption, footer };
}

/** True when the dialog's own lines (tab line to first option) hold the header and the question. */
function asksThis(dialog: Dialog, mark: QuestionMark): boolean {
  const own = plain(dialog.lines.slice(dialog.tab, dialog.firstOption).join(""));
  return own.includes(mark.header) && own.includes(mark.question);
}

/** True when the options below the question are `labels`, numbered in order from 1. */
function offers(dialog: Dialog, labels: readonly string[]): boolean {
  const options = plain(dialog.lines.slice(dialog.firstOption, dialog.footer).join(""));
  let from = 0;
  for (const [index, label] of labels.entries()) {
    const at = options.indexOf(plain(`${index + 1}.${label}`), from);
    if (at < 0) return false;
    from = at + 1;
  }
  return true;
}

/**
 * True when the screen shows the open question dialog of `mark`; with `labels`, also its options in that order. Escape
 * for "Chat about this" needs the dialog; a typed option number needs the options too.
 */
export function questionDialogShown(screen: string, mark: QuestionMark, labels?: readonly string[]): boolean {
  const dialog = openDialog(screen);
  if (dialog === null || !asksThis(dialog, mark)) return false;
  return labels === undefined || offers(dialog, labels);
}

const isRule = (line: string | undefined): boolean => line !== undefined && RULE.test(line);

/**
 * True when the screen shows Claude Code's empty prompt and no dialog: "❯" alone between two rules, below every dialog
 * footer. A prompt with the owner's own words in it is not empty: nothing is typed after them.
 */
export function emptyPromptShown(screen: string): boolean {
  const lines = screen.split("\n");
  const prompt = lines.findLastIndex((line, index) => line.trim() === PROMPT && isRule(lines[index - 1]) && isRule(lines[index + 1]));
  if (prompt < 0) return false;
  return !lines.slice(prompt).some((line) => CANCEL_FOOTER.test(line));
}
