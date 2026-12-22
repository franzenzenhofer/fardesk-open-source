// A file's dialog taller than a terminal that keeps no history (#579): proven by the end of its content. Screens and calls
// from Claude Code 2.1.355 (haiku), fullscreen renderer: test/fixtures/screens/permission-tall-file-*.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fixturePath } from "../../test/support/env.js";
import { fileCallOf, tallFileShown } from "./fileReach.js";
import type { FileCall } from "./fileReach.js";
import { TAIL_LENGTH, compact, cutDialog } from "./screenReach.js";
import { terminalShapeOf } from "./terminalKeys.js";

type Recorded = { tool: string; input: Record<string, string> };
const NAMES = ["new", "new-narrow", "overwrite", "edit", "edit-narrow"] as const;
type Name = (typeof NAMES)[number];

const calls = JSON.parse(readFileSync(fixturePath("screens", "permission-tall-file-calls.json"), "utf8")) as Record<Name, Recorded>;
const screen = (name: Name): string => readFileSync(fixturePath("screens", `permission-tall-file-${name}-2.1.355.txt`), "utf8");
const lines = (name: Name): string[] => screen(name).replace(/\n$/u, "").split("\n");
const text = (rows: readonly string[]): string => `${rows.join("\n")}\n`;

function call(name: Name, changes: Record<string, string> = {}): FileCall {
  const { tool, input } = calls[name];
  const found = fileCallOf(tool, { ...input, ...changes });
  if (found === null) throw new Error(`no file call in ${name}`);
  return found;
}

const contentOf = (name: Name): string => calls[name].input["content"] ?? calls[name].input["new_string"] ?? "";
/** The recorded screen with one row changed by hand. */
const withRow = (name: Name, match: string, change: (row: string) => string): string => {
  const rows = lines(name);
  const at = rows.findIndex((row) => row.includes(match));
  expect(at).toBeGreaterThanOrEqual(0);
  return text(rows.map((row, index) => (index === at ? change(row) : row)));
};

describe("tallFileShown: the open dialog of a file, cut at the top, is exactly this request's", () => {
  it.each(NAMES)("%s: recognised from the end of its content, and no other request is", (name) => {
    expect(tallFileShown(screen(name), call(name))).toBe(true);
    for (const other of NAMES.filter((entry) => entry !== name)) expect(tallFileShown(screen(name), call(other))).toBe(false);
  });

  it.each(NAMES)("%s: the same content for another file is another request", (name) => {
    expect(tallFileShown(screen(name), call(name, { file_path: "/work/notes/other.txt" }))).toBe(false);
  });

  it.each(NAMES)("%s: one sign changed in what is on the screen is another request", (name) => {
    const content = contentOf(name);
    const at = content.trimEnd().length - 5;
    const changed = `${content.slice(0, at)}#${content.slice(at + 1)}`;
    expect(tallFileShown(screen(name), call(name, name.startsWith("edit") ? { new_string: changed } : { content: changed }))).toBe(false);
  });

  it("a new file that only ends alike has other line numbers", () => {
    const content = contentOf("new");
    expect(tallFileShown(screen("new"), call("new", { content: `one line more\n${content}` }))).toBe(false);
    expect(tallFileShown(screen("new"), call("new", { content: content.split("\n").slice(1).join("\n") }))).toBe(false);
  });

  it("an edit that takes away a line the request does not name is another request", () => {
    const gone = withRow("edit", "Last tree line 1", (row) => row.replace("  Last", " -Last"));
    expect(tallFileShown(gone, call("edit"))).toBe(false);
    expect(tallFileShown(gone, call("edit", { old_string: "MIDDLE\nLast tree line 1" }))).toBe(true);
  });

  it("an edit that only takes lines away is proven by them", () => {
    const away = text(lines("edit").map((row) => row.replace(/^( +\d+ )\+/u, "$1-")));
    const { old_string: before = "", new_string: after = "" } = calls["edit"].input;
    expect(tallFileShown(away, call("edit", { old_string: after, new_string: before }))).toBe(true);
    expect(tallFileShown(away, call("edit", { old_string: before, new_string: after }))).toBe(false);
  });

  it("needs a long end: a terminal that shows fewer than the minimum of signs proves nothing", () => {
    const short = lines("new").slice(-14);
    expect(compact((cutDialog(text(short))?.rows ?? []).join("")).length).toBeLessThan(TAIL_LENGTH);
    expect(tallFileShown(text(short), call("new"))).toBe(false);
  });

  it("refuses a dialog that fits, one with a line of the chat in it, and one that is no longer open", () => {
    const rows = lines("new");
    expect(tallFileShown(text(rows.filter((row) => !row.includes("more lines"))), call("new"))).toBe(false);
    expect(tallFileShown(text(["⏺ Write(tea-lines.txt)", ...rows]), call("new"))).toBe(false);
    expect(tallFileShown(text([...rows, "─".repeat(100), "❯ "]), call("new"))).toBe(false);
    expect(tallFileShown("", call("new"))).toBe(false);
  });
});

describe("fileCallOf: which requests can be proven this way", () => {
  it("takes a Write and an Edit with all their words, and nothing else", () => {
    expect(fileCallOf("Write", { file_path: "/work/tea.txt", content: "green" })).toEqual({ name: "tea.txt", kind: "write", content: "green" });
    expect(fileCallOf("Edit", { file_path: "/work/tea.txt", old_string: "a", new_string: "b" })).toEqual({ name: "tea.txt", kind: "edit", before: "a", after: "b" });
    expect(fileCallOf("Write", { file_path: "/work/tea.txt" })).toBeNull();
    expect(fileCallOf("Write", { content: "green" })).toBeNull();
    expect(fileCallOf("NotebookEdit", { notebook_path: "/work/tea.ipynb", new_source: "1" })).toBeNull();
    expect(fileCallOf("Bash", { command: "ls" })).toBeNull();
  });

  it("the request's shape carries it", () => {
    expect(terminalShapeOf("Write", { file_path: "/work/tea.txt", content: "green" })).toMatchObject({ kind: "permission", file: { name: "tea.txt" } });
    expect(terminalShapeOf("Bash", { command: "ls" })).not.toHaveProperty("file");
  });
});
