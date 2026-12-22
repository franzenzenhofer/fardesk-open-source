// What a permission card shows of a tool's input: everything the terminal shows, so nothing is approved unseen
// (owner, 2026-11-23). An edit is its file and the changed lines, a new file its content, any other tool its fields.
import { z } from "zod";
import { lineDiff } from "../core/lineDiff.js";

/** Far more than anybody reads on a phone; what is left out is said. */
export const INPUT_MAX_CHARS = 60_000;

const replacementSchema = z.looseObject({ old_string: z.string(), new_string: z.string(), replace_all: z.boolean().optional() });
const writeSchema = z.looseObject({ content: z.string() });
const multiEditSchema = z.looseObject({ edits: z.array(replacementSchema).min(1) });
const notebookSchema = z.looseObject({ new_source: z.string() });

function bounded(text: string): string {
  const left = text.length - INPUT_MAX_CHARS;
  return left <= 0 ? text : `${text.slice(0, INPUT_MAX_CHARS)}\n... ${String(left)} more characters, see the terminal`;
}

function replacementText({ old_string: before, new_string: after, replace_all: all }: z.infer<typeof replacementSchema>): string {
  return [...(all === true ? ["Every occurrence:"] : []), ...lineDiff(before, after)].join("\n");
}

function changeText(input: unknown): string {
  const one = replacementSchema.safeParse(input);
  if (one.success) return replacementText(one.data);
  const many = multiEditSchema.safeParse(input);
  if (many.success) return many.data.edits.map(replacementText).join("\n\n");
  return writeSchema.safeParse(input).data?.content ?? notebookSchema.safeParse(input).data?.new_source ?? "";
}

/** The file, then what changes in it: the content of a new file, or the lines taken out ("- ") and put in ("+ "). */
export function editText(path: string, input: unknown): string {
  const change = changeText(input);
  return change.trim() === "" ? path : bounded(`${path}\n\n${change}`);
}

const valueText = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value));

/** Every field on its own line ("to: ..."), whole; the JSON of an input that is no object with fields. */
export function fieldsText(input: unknown): string {
  if (input === undefined) return "";
  if (typeof input !== "object" || input === null || Array.isArray(input)) return bounded(JSON.stringify(input));
  return bounded(Object.entries(input).map(([key, value]) => `${key}: ${valueText(value)}`).join("\n"));
}
