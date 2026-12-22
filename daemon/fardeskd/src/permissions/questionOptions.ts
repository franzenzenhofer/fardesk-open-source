// The numbered options of Claude Code's question dialog, as rows of the screen (test/fixtures/screens/question-*.txt).
// Up to 2.1.353 an option starts at the left edge ("❯ 1. Green tea", "  2. Black tea"), since 2.1.354 two columns further
// in; a description stands further in than any option, so its own numbers are never taken for one.

const OPTION_ROW = /^(?: {2})?(?:❯ | {2})(\d+)\. (.*?)\s*$/u;
/** The options Claude Code adds below a question's own: the last one since 2.1.354, the other two before. */
const ADDED_OPTIONS: ReadonlySet<string> = new Set(["Typesomething.", "Chataboutthis", "Typesomethingelse"]);
/** Since 2.1.355 a list with no room for all its options ends with this line instead of the options left out. */
const HIDDEN_BELOW = /^\s*↓ (\d+) more\s*$/u;
/** The options 2.1.355 adds to a question's own: "Type something else". */
const ADDED_COUNT = 1;

const compact = (text: string): string => text.replace(/\s+/gu, "");

type OptionRow = { digit: string; label: string };

export const isOptionRow = (row: string): boolean => OPTION_ROW.test(row);

function optionRows(rows: readonly string[]): OptionRow[] {
  return rows.flatMap((row) => {
    const match = OPTION_ROW.exec(row);
    return match === null ? [] : [{ digit: match[1] ?? "", label: compact(match[2] ?? "") }];
  });
}

const inOrder = (options: readonly OptionRow[]): boolean => options.every((option, index) => option.digit === String(index + 1));
const startWith = (options: readonly OptionRow[], labels: readonly string[]): boolean => labels.every((label, index) => options[index]?.label === compact(label));

/** True when the numbered options are `labels` from 1 on, in order, and after them only the ones Claude Code adds. */
export function offersExactly(rows: readonly string[], labels: readonly string[]): boolean {
  const options = optionRows(rows);
  return options.length >= labels.length && inOrder(options) && startWith(options, labels) && options.slice(labels.length).every((option) => ADDED_OPTIONS.has(option.label));
}

/** How many options the list says it leaves out at its end ("↓ 2 more"); 0 when it shows them all. */
export function hiddenOptions(rows: readonly string[]): number {
  return Number(HIDDEN_BELOW.exec(rows.findLast((row) => row.trim() !== "") ?? "")?.[1] ?? 0);
}

/**
 * True when a list that leaves out `hidden` options at its end can only be this one: the options it shows are the first
 * of `labels`, in order, and with the hidden ones they are as many as `labels` and the one Claude Code adds. A number
 * key picks a hidden option too (2.1.355, read on a live session).
 */
export function offersWithHidden(rows: readonly string[], labels: readonly string[], hidden: number): boolean {
  const options = optionRows(rows);
  return options.length > 0 && options.length + hidden === labels.length + ADDED_COUNT && inOrder(options) && startWith(options, labels.slice(0, options.length));
}
