// A dialog of Claude Code that no request describes, read from the chat's terminal (#255, feature "screen-dialogs").
// Claude Code shows some dialogs without a hook: a notice at start, a picker the user opened, an offer about a mode. The
// chat then waits ("dialog open") and the phone had nothing to show. The phone gets the dialog's own words; a numbered
// choice is typed only after a fresh read shows the very same words (`id`, compared whole; never a key typed blind).
//
// What counts as a dialog (Claude Code 2.1.334, read on live sessions; test/fixtures/screens/dialog-*.txt): the last thing
// on the screen is a footer ("Esc to cancel", "Enter to confirm", ...) below a top rule ("────", or "▔▔▔▔" in the
// fullscreen renderer), with no line of the chat between them. Its choices are the lines "N. words", numbered 1, 2, 3 ...
// in order, one of them marked "❯" (the selected one). Options without numbers ("❯ No, exit"), or a dialog too long to
// show whole, are shown as words without choices: answered at the computer.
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

/** The dialog at the bottom of the screen, or null when the screen does not end with one. */
export function screenDialogOf(screen: string): ScreenDialog | null {
  const lines = linesOf(screen);
  const footer = lines.findLastIndex((line) => line.trim() !== "");
  const footerLine = lines[footer] ?? "";
  if (!CANCEL_FOOTER.test(footerLine) && !ENTER_FOOTER.test(footerLine)) return null;
  const top = lines.slice(0, footer).findLastIndex((line) => TOP_RULE.test(line));
  if (top < 0) return null;
  const own = lines.slice(top + 1, footer + 1);
  if (own.some((line) => CHAT_LINE.test(line))) return null;
  const whole = plainLines(own).join("\n").replace(/^\n+/u, "");
  const cut = whole.length > MAX_DIALOG_CHARS;
  const text = cut ? whole.slice(0, MAX_DIALOG_CHARS) : whole;
  const choices = cut || !own.some((line) => line.includes(POINTER)) ? [] : choicesOf(own);
  return { id: createHash("sha256").update(text).digest("hex"), text, choices, cut };
}
