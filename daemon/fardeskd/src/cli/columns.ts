// Plain text tables of the command line, and text from outside made safe for one line of a terminal.

const GAP = "  ";

/** Control and invisible characters, line breaks among them: with one of them a text could write lines of its own or move the cursor. */
const UNSAFE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** Rows as aligned columns; the last column is not padded. No cell can leave its line, whoever wrote it. */
export function columns(table: readonly (readonly string[])[]): string[] {
  const rows = table.map((row) => row.map((cell) => cell.replace(UNSAFE, " ")));
  const widths = (rows[0] ?? []).map((_, index) => Math.max(...rows.map((row) => row[index]?.length ?? 0)));
  return rows.map((row) => row.map((cell, index) => (index === row.length - 1 ? cell : cell.padEnd(widths[index] ?? 0))).join(GAP).trimEnd());
}

/** A chat title or a device name is text somebody else wrote: no control characters or line breaks, and not longer than `max`. */
export function oneLine(text: string, max: number): string {
  const flat = text.replace(UNSAFE, " ").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 3)}...` : flat;
}

/** JSON for a terminal: JSON.stringify leaves some control characters raw, here they are escapes too. */
export const jsonText = (value: unknown): string =>
  JSON.stringify(value, null, 2).replace(/[\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/gu, (found) => found.split("").map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`).join(""));

export const count = (amount: number, one: string, many = `${one}s`): string => `${amount} ${amount === 1 ? one : many}`;
