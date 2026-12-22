// The permission dialogs that are proven line for line (#240), as Claude Code 2.1.355 draws them
// (test/fixtures/screens/permission-{websearch,skill,mcp}*.txt). Below the rule on top stands what the tool is; between
// two dashed rules what it was called with:
//   WebSearch   "Tool use" ... ╌╌╌ Web Search("words"[, only allowing domains: a, b][, blocking domains: c]) ╌╌╌
//   MCP tool    "Tool use", "<server> — <Tool Name> Tool: (MCP)" ╌╌╌ one "key: value" per argument ╌╌╌
//   Skill       'Use skill "name"?' as the title; its arguments are not shown, so a call with any is never typed.
// Everything shown must be the request's and everything of the request must be shown: a key is typed only then.

/** The dashed rule around what a tool was called with. */
export const DASHED_RULE = /^\s*╌{8,}\s*$/u;

/** An argument of an MCP call as its dialog may draw it: `inline` after "key: ", or `block` behind "│ " below "key:". */
export type McpValue = { key: string; inline: string; block: string | null };

/** `mark`: what names the request in its dialog; empty: its dialog cannot prove it, and it is never typed. */
export type ToolMark =
  | { mark: string; match: "skill" }
  | { mark: string; match: "search" }
  | { mark: string; match: "mcp"; server: string; values: McpValue[] };

const MCP_SEPARATOR = "__";
const SEARCH_MODE = "standard";
const SEARCH_KEYS: readonly string[] = ["query", "mode", "allowed_domains", "blocked_domains"];
const MCP_TITLE = /^\s*(.+?) — (.+?) Tool: \(MCP\)\s*$/u;
/** A line of a value too long for the key's line. */
const VALUE_ROW = /^\s*│/u;

/** Without white space and frame signs: a wrapped, indented or framed line reads the same. */
const plain = (text: string): string => text.replace(/[\s─-╿]/g, "");
const nameOf = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();

const record = (input: unknown): Record<string, unknown> => (typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {});
const isScalar = (value: unknown): value is string | number | boolean => ["string", "number", "boolean"].includes(typeof value);

/** The words of a domain filter, "" without one; null when it is not a list of names. */
function domainsOf(value: unknown, words: string): string | null {
  if (value === undefined) return "";
  if (!Array.isArray(value) || value.length === 0 || !value.every((domain) => typeof domain === "string")) return null;
  return `, ${words}: ${value.join(", ")}`;
}

/** The line that shows a search; empty when the call says something its dialog was not seen to show. */
function searchLine(input: unknown): string {
  const call = record(input);
  const { query, mode = SEARCH_MODE } = call;
  const allowed = domainsOf(call["allowed_domains"], "only allowing domains");
  const blocked = domainsOf(call["blocked_domains"], "blocking domains");
  const known = Object.keys(call).every((key) => SEARCH_KEYS.includes(key)) && mode === SEARCH_MODE;
  if (!known || typeof query !== "string" || query === "" || allowed === null || blocked === null) return "";
  return `Web Search("${query}"${allowed}${blocked})`;
}

/** The title of a skill's dialog; empty for a call with arguments, which the dialog does not show. */
function skillTitle(input: unknown): string {
  const { skill, args, ...rest } = record(input);
  const bare = (args === undefined || args === "") && Object.keys(rest).length === 0;
  return bare && typeof skill === "string" && skill !== "" ? `Use skill "${skill}"?` : "";
}

/** One argument as its dialog draws it; null for a kind of value that was not seen (an object, nothing). */
function mcpValue([key, value]: [string, unknown]): McpValue | null {
  if (typeof value === "string") return { key, inline: JSON.stringify(value), block: value };
  if (isScalar(value) || (Array.isArray(value) && value.every(isScalar))) return { key, inline: JSON.stringify(value), block: null };
  return null;
}

function mcpMark(toolName: string, input: unknown): ToolMark {
  const [, server = "", ...rest] = toolName.split(MCP_SEPARATOR);
  const entries = Object.entries(record(input));
  const values = entries.flatMap((entry) => mcpValue(entry) ?? []);
  // Without arguments nothing was seen that tells two calls apart.
  const shown = values.length === entries.length && values.length > 0;
  return { mark: shown ? rest.join(MCP_SEPARATOR) : "", match: "mcp", server, values };
}

export function toolMark(toolName: string, input: unknown): ToolMark {
  if (toolName === "WebSearch") return { mark: searchLine(input), match: "search" };
  if (toolName === "Skill") return { mark: skillTitle(input), match: "skill" };
  return mcpMark(toolName, input);
}

/** The dialog's lines above and between the first two dashed rules; null without both. */
function partsOf(own: readonly string[]): { title: string[]; called: string[] } | null {
  const first = own.findIndex((line) => DASHED_RULE.test(line));
  const second = own.findIndex((line, index) => index > first && DASHED_RULE.test(line));
  return first < 0 || second < 0 ? null : { title: own.slice(0, first), called: own.slice(first + 1, second) };
}

/** How many lines from `at` show this argument; 0 when they do not. A value's own lines start with "│", so it cannot pose as the next key. */
function linesShowing(called: readonly string[], at: number, { key, inline, block }: McpValue): number {
  const line = (called[at] ?? "").trim();
  if (!line.startsWith(`${key}:`)) return 0;
  const rest = line.slice(key.length + 1);
  if (rest.trim() !== "") return plain(rest) === plain(inline) ? 1 : 0;
  const after = called.slice(at + 1);
  const end = after.findIndex((row) => !VALUE_ROW.test(row));
  const rows = end < 0 ? after : after.slice(0, end);
  return block !== null && rows.length > 0 && plain(rows.join("")) === plain(block) ? rows.length + 1 : 0;
}

function showsValues(called: readonly string[], values: readonly McpValue[]): boolean {
  let at = 0;
  for (const value of values) {
    const lines = linesShowing(called, at, value);
    if (lines === 0) return false;
    at += lines;
  }
  return at === called.length;
}

/** True when the own lines of an open dialog (top rule to question) are those of exactly this request. */
export function toolDialogShown(own: readonly string[], wanted: ToolMark): boolean {
  const parts = partsOf(own);
  if (parts === null || wanted.mark === "") return false;
  const title = parts.title.filter((line) => line.trim() !== "");
  if (wanted.match === "skill") return plain(title[0] ?? "") === plain(wanted.mark);
  if (!(title[0] ?? "").trim().startsWith("Tool use")) return false;
  if (wanted.match !== "mcp") return plain(parts.called.join("")) === plain(wanted.mark);
  const named = title.map((line) => MCP_TITLE.exec(line)).find((match) => match !== null);
  if (named?.[1] !== wanted.server || nameOf(named[2] ?? "") !== nameOf(wanted.mark)) return false;
  return showsValues(parts.called, wanted.values);
}
