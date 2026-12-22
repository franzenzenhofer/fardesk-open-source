// A file's permission dialog taller than the terminal (#579), read on Claude Code 2.1.355 in its fullscreen renderer, which
// keeps nothing above the screen (test/fixtures/screens/permission-tall-file-*.txt). The file's path, on the dialog's top,
// cannot be read there. What is left: the end of the content between the top of the screen and the last dashed rule, then
// the question with the file's name. The content stands with a line number before each line:
//   a new file            "  59 Good tea deserves"            a wrapped line goes on below its text, without a number
//   an overwrite, an edit "  59 +Good tea deserves"           "+" new, "-" gone, " " as before; wrapped: "    +rest of it"
// It is proven like a command by its end (screenReach.ts, #255) and rests on the same grounds: the open dialog is the last
// thing on the screen, everything above the dashed rule is its own, and at least TAIL_LENGTH signs of it, white space taken
// out, are this request's. Any row of another form: not proven, nothing is typed.

import { basename } from "node:path";
import { TAIL_LENGTH, compact, cutDialog } from "./screenReach.js";

/** What a Write or an Edit was called with, as far as its dialog shows it. */
export type FileCall = { name: string } & ({ kind: "write"; content: string } | { kind: "edit"; before: string; after: string });

/** Two columns in front of the line numbers. */
const NUMBER_INDENT = 2;
const DIFF_ROW = /^\s*(?:\d+ )?([+-])(.*)$/u;
const KEPT_ROW = /^\s*\d+(?: {2}(.*))?$/u;
/** A kept line the terminal wrapped, or an empty row. */
const KEPT_REST = /^\s*$|^\s{4,}\S/u;

const record = (input: unknown): Record<string, unknown> => (typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {});

/** The call of a tool whose cut dialog can be proven; null for every other tool or an input of another form. */
export function fileCallOf(toolName: string, toolInput: unknown): FileCall | null {
  const { file_path: path, content, old_string: before, new_string: after } = record(toolInput);
  if (typeof path !== "string" || path === "") return null;
  const name = basename(path);
  if (toolName === "Write" && typeof content === "string") return { name, kind: "write", content };
  if (toolName === "Edit" && typeof before === "string" && typeof after === "string") return { name, kind: "edit", before, after };
  return null;
}

/** The text of a new file's rows, white space and line numbers taken out; null when a row has another form. */
function newFileText(rows: readonly string[], content: string): string | null {
  const lines = content.replace(/\n$/u, "").split("\n").length;
  const width = NUMBER_INDENT + String(lines).length;
  const texts: string[] = [];
  let next: number | null = null;
  for (const row of rows) {
    const gutter = row.slice(0, width + 1).trim();
    if (gutter !== "" && (!/^\d+$/u.test(gutter) || (next !== null && Number(gutter) !== next))) return null;
    if (gutter !== "") next = Number(gutter) + 1;
    texts.push(row.slice(width + 1));
  }
  // The last number is the content's last line: the end of this content, not of one that only ends alike.
  return next === lines + 1 ? compact(texts.join("")) : null;
}

function newFileShown(rows: readonly string[], content: string): boolean {
  const shown = newFileText(rows, content);
  return shown !== null && shown.length >= TAIL_LENGTH && compact(content).endsWith(shown);
}

type Run = { sign: "+" | "-"; text: string };

/** The new and the gone lines of a diff, neighbours joined; null when a row has another form. */
function runsOf(rows: readonly string[]): Run[] | null {
  const runs: Run[] = [];
  let open = false;
  for (const row of rows) {
    const [, sign, text = ""] = DIFF_ROW.exec(row) ?? [];
    if (sign === "+" || sign === "-") {
      const last = runs.at(-1);
      if (open && last?.sign === sign) last.text += compact(text);
      else runs.push({ sign, text: compact(text) });
      open = true;
    } else if (KEPT_ROW.test(row) || KEPT_REST.test(row)) {
      open = false;
    } else {
      return null;
    }
  }
  return runs;
}

/** Every new line shown is the request's, every gone line too when the request names them, and one run of them is long enough. */
function diffShown(rows: readonly string[], after: string, before: string | null): boolean {
  const runs = runsOf(rows);
  if (runs === null) return false;
  const known = runs.filter((run) => run.sign === "+" || before !== null);
  const whole = { "+": compact(after), "-": compact(before ?? "") };
  return known.some((run) => run.text.length >= TAIL_LENGTH) && known.every((run) => whole[run.sign].includes(run.text));
}

/** True when the screen shows the open dialog of exactly this Write or Edit, cut at its top. Any other screen: false. */
export function tallFileShown(screen: string, call: FileCall): boolean {
  const dialog = cutDialog(screen);
  if (dialog === null) return false;
  const asks = (verb: string): boolean => compact(dialog.question) === compact(`Do you want to ${verb} ${call.name}?`);
  if (call.kind === "edit") return asks("make this edit to") && diffShown(dialog.rows, call.after, call.before);
  if (asks("create")) return newFileShown(dialog.rows, call.content);
  return asks("overwrite") && diffShown(dialog.rows, call.content, null);
}
