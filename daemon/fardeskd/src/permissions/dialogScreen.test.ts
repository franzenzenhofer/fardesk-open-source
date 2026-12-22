import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fixturePath } from "../../test/support/env.js";
import { MARK_LENGTH, permissionDialogShown, permissionMark } from "./dialogScreen.js";
import type { PermissionMark } from "./dialogScreen.js";

const OPTIONS = ["  ❯ 1. Yes", "    2. Yes, and don't ask again for npm test commands in ~/code/app", "    3. No, and tell Claude what to do differently (esc)"];
const RULE = "─".repeat(80);

const dialog = (...above: string[]): string =>
  ["⏺ Running the tests now.", "", "╭──────────────────────────────╮", ...above, "", " Do you want to proceed?", ...OPTIONS, "╰──────────────────────────────╯", ""].join("\n");

const command = (mark: string): PermissionMark => ({ mark, match: "line" });
const screenFixture = (name: string): string => readFileSync(fixturePath("screens", name), "utf8");

describe("permissionDialogShown", () => {
  it.each([
    ["the open Bash dialog of the request", dialog(" Bash command", "", "   npm test", "   Run the tests"), "npm test", true],
    ["a command the terminal wrapped", dialog(" Bash command", "   npm run test:unit -- --rep", "   orter=verbose"), "npm run test:unit -- --reporter=verbose", true],
    ["a longer command that starts with the request's whole first line (DPA-5)", dialog(" Bash command", "   ls && rm x"), "ls", false],
    ["a first line cut at the mark length still matches the start of the command", dialog(" Bash command", `   ${"x".repeat(MARK_LENGTH)}yz`), "x".repeat(MARK_LENGTH), true],
    ["the dialog of another command", dialog(" Bash command", "   rm -rf build"), "npm test", false],
    ["no dialog: the command only in the chat above", "⏺ Bash(npm test)\n  ⎿  12 passed\n\n> ", "npm test", false],
    ["the question without its options (still drawing)", `${RULE}\n   npm test\n Do you want to proceed?`, "npm test", false],
    ["an empty mark never matches", dialog("   npm test"), "", false],
    ["an empty screen", "", "npm test", false],
  ])("%s", (_name, screen, mark, shown) => {
    expect(permissionDialogShown(screen, command(mark))).toBe(shown);
  });

  it("is still the open dialog with a status line below its last option (#444)", () => {
    expect(permissionDialogShown(`${dialog(" Bash command", "   npm test")}  ⏵⏵ accept edits on (shift+tab to cycle)\n`, command("npm test"))).toBe(true);
  });

  it("looks at the last question on the screen, not an older one above it", () => {
    const older = dialog(" Bash command", "   npm test");
    const newer = [RULE, " Bash command", "   rm -rf build", " Do you want to proceed?", ...OPTIONS].join("\n");
    expect(permissionDialogShown(`${older}\n${newer}`, command("npm test"))).toBe(false);
  });

  it("finds the command of a real Claude Code 2.1.333 dialog between its top rule and its question", () => {
    expect(permissionDialogShown(screenFixture("question-answered-permission-open.txt"), command("touch kettle-ready.txt"))).toBe(true);
  });

  // M-1 (security review of 2026-12-01): the request's words count only inside the dialog itself.
  it("never counts the words that stand above the dialog's top frame: the tool-call line of another request (M-1)", () => {
    const screen = ["⏺ Bash(npm test)", "  ⎿  Running…", "", RULE, " Bash command", "", "   rm -rf build", "   Clean the build", "", " Do you want to proceed?", ...OPTIONS].join("\n");
    expect(permissionDialogShown(screen, command("npm test"))).toBe(false);
  });

  it("is not sure without the dialog's top frame, so it never matches (M-1)", () => {
    expect(permissionDialogShown([" Bash command", "", "   npm test", "", " Do you want to proceed?", ...OPTIONS].join("\n"), command("npm test"))).toBe(false);
  });

  it("takes a command only where a line starts with it: a command that merely contains it is another one (M-1)", () => {
    expect(permissionDialogShown(dialog(" Bash command", "   sudo npm test && rm -rf build"), command("npm test"))).toBe(false);
  });
});

describe("permissionDialogShown for an address (WebFetch, DPA-5)", () => {
  const address = (mark: string): PermissionMark => ({ mark, match: "url" });
  const fetch = dialog(" Fetch", "", "   https://example.com/docs/page", "   Claude wants to fetch content from example.com");

  it.each([
    ["the whole address on its line", fetch, "https://example.com/docs/page", true],
    ["only the start of the shown address", fetch, "https://example.com/docs", false],
    ["another address of the same host", fetch, "https://example.com/other", false],
    ["an address that only ends the shown one", dialog(" Fetch", "", "   https://a.com/?to=https://b.com/x"), "https://b.com/x", false],
    ["a word of the dialog's own words", fetch, "example.com", false],
  ])("%s", (_name, screen, url, shown) => {
    expect(permissionDialogShown(screen, address(url))).toBe(shown);
  });
});

describe("permissionDialogShown for a file (Edit, Write)", () => {
  const CWD = "/Users/dev/projects/kettle";
  const file = (mark: string): PermissionMark => ({ mark, match: "path" });
  const writeDialog = screenFixture("plan-approved-write-asks.txt");

  it("matches the path as the dialog shows it, relative to the chat's folder", () => {
    expect(permissionDialogShown(writeDialog, file(`${CWD}/tea.txt`), CWD)).toBe(true);
  });

  it("matches a path the dialog shows whole", () => {
    const screen = [RULE, " Edit file", " /Users/dev/elsewhere/src/main.ts", "╌╌╌╌", " - a", " + b", " Do you want to make this edit to main.ts?", " ❯ 1. Yes", "   2. No"].join("\n");
    expect(permissionDialogShown(screen, file("/Users/dev/elsewhere/src/main.ts"), CWD)).toBe(true);
  });

  it("refuses a file of the same name in another folder (M-1)", () => {
    expect(permissionDialogShown(writeDialog, file(`${CWD}/lib/tea.txt`), CWD)).toBe(false);
  });

  it("refuses a Bash dialog whose command names the file: its question does not name it (M-1)", () => {
    const screen = [RULE, " Bash command", "", "   tea.txt", "", " Do you want to proceed?", ...OPTIONS].join("\n");
    expect(permissionDialogShown(screen, file(`${CWD}/tea.txt`), CWD)).toBe(false);
  });

  it("refuses when the path stands only above the dialog (M-1)", () => {
    const screen = ["⏺ Write(tea.txt)", RULE, " Create file", " notes.txt", " Do you want to create notes.txt?", " ❯ 1. Yes", "   2. No"].join("\n");
    expect(permissionDialogShown(screen, file(`${CWD}/tea.txt`), CWD)).toBe(false);
  });

  it("refuses a relative path when the chat's folder is not known: only the whole path counts then", () => {
    expect(permissionDialogShown(writeDialog, file(`${CWD}/tea.txt`))).toBe(false);
  });
});

describe("permissionMark", () => {
  it.each([
    ["Bash", { command: "\n  npm test -- --watch=false\nnpm run lint" }, { mark: "npm test -- --watch=false", match: "line" }],
    ["Bash", { command: "x".repeat(MARK_LENGTH + 10) }, { mark: "x".repeat(MARK_LENGTH), match: "line" }],
    ["Edit", { file_path: "/Users/dev/code/app/main.ts" }, { mark: "/Users/dev/code/app/main.ts", match: "path" }],
    ["Write", { file_path: "/Users/dev/code/app/tea.txt" }, { mark: "/Users/dev/code/app/tea.txt", match: "path" }],
    ["NotebookEdit", { notebook_path: "/Users/dev/notes/plot.ipynb" }, { mark: "/Users/dev/notes/plot.ipynb", match: "path" }],
    ["WebFetch", { url: "https://example.com/docs/page" }, { mark: "https://example.com/docs/page", match: "url" }],
    ["WebFetch", {}, { mark: "", match: "url" }],
    ["mcp__docs__search_pages", { query: "tea" }, { mark: "search_pages", match: "mcp", server: "docs", values: [{ key: "query", inline: '"tea"', block: "tea" }] }],
    ["Bash", {}, { mark: "", match: "line" }],
  ])("%s %j -> %j", (tool, input, mark) => {
    expect(permissionMark(tool, input)).toEqual(mark);
  });
});
