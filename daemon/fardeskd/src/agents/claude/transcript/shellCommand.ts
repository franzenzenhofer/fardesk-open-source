// A command the user ran himself with "!" in the terminal: Claude Code records the command and what it printed as two
// user lines of their own. The command is the user's message, the output a block of code under it.
import { stripVTControlCharacters } from "node:util";

const SHELL_INPUT = /^<bash-input>([\s\S]*)<\/bash-input>$/;
const SHELL_OUTPUT = /^<bash-stdout>([\s\S]*)<\/bash-stdout><bash-stderr>([\s\S]*)<\/bash-stderr>$/;
/** The end of a long output is what counts (the result, the error); the start is cut, at a line break. */
export const SHELL_OUTPUT_MAX = 4_000;
export const SHELL_CUT_MARK = "...";
const FENCE = "```";

export function shellCommand(text: string): string | null {
  const command = SHELL_INPUT.exec(text.trim())?.[1]?.trim() ?? "";
  return command === "" ? null : `! ${command}`;
}

function lastLines(text: string): string {
  if (text.length <= SHELL_OUTPUT_MAX) return text;
  const tail = text.slice(-SHELL_OUTPUT_MAX);
  return `${SHELL_CUT_MARK}\n${tail.slice(tail.indexOf("\n") + 1)}`;
}

/** A fence longer than any run of backticks inside, so the output cannot end the block. */
function fenceFor(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((run) => run[0].length));
  return "`".repeat(Math.max(FENCE.length, longest + 1));
}

/** What the command printed, errors last, as Markdown; null when it printed nothing. */
export function shellOutput(text: string): string | null {
  const found = SHELL_OUTPUT.exec(text.trim());
  if (found === null) return null;
  const printed = [found[1] ?? "", found[2] ?? ""].map((part) => stripVTControlCharacters(part).trimEnd()).filter((part) => part !== "");
  if (printed.length === 0) return null;
  const shown = lastLines(printed.join("\n"));
  const fence = fenceFor(shown);
  return `${fence}\n${shown}\n${fence}`;
}
