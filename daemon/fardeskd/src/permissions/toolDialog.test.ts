// #240: permissions of the other tools, proven on the dialogs Claude Code 2.1.355 drew for them in a tmux pane of
// 80 x 24 (test/fixtures/screens/permission-{websearch,webfetch,skill,mcp}*.txt). A dialog that does not show what tells
// this request from another one is never typed into.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fixturePath } from "../../test/support/env.js";
import { permissionDialogShown } from "./dialogScreen.js";
import { canType, terminalShapeOf } from "./terminalKeys.js";

const screen = (name: string): string => readFileSync(fixturePath("screens", `permission-${name}.txt`), "utf8");

/** True when the screen is proven to be the dialog of this tool call. */
function proven(name: string, toolName: string, input: unknown): boolean {
  const shape = terminalShapeOf(toolName, input);
  return shape?.kind === "permission" && canType(shape, "pane") && permissionDialogShown(screen(name), shape, "/work");
}

const QUERY = { query: "how long to steep green tea", mode: "standard" };
const FILTERED = { query: "green tea steeping time", mode: "standard" };
const BOIL = "mcp__kettle__boil_water";
const MORNING = { cups: 2, note: "for the morning meeting" };
const LONG = { cups: 2, note: "the kettle is warm and the cups are ready for the morning meeting in the small kitchen on the third floor, where the green tea waits beside the black tea and the oolong, and nobody has yet found the spoons that were in the drawer yesterday" };
const TYPES = { cups: 2, strong: true, leaves: ["green", "black"] };
const TALL = { cups: 2, note: Array.from({ length: 40 }, (_, index) => `cup ${String(index + 1).padStart(2, "0")} waits on the tray for the meeting`).join("\n") };
const PAGE = { url: "https://example.com/tea", prompt: "What is this page about?" };

describe("the permission dialogs of WebSearch, WebFetch, Skill and MCP tools", () => {
  it.each<[string, string, unknown]>([
    ["websearch", "WebSearch", QUERY],
    ["websearch-allowed-domains", "WebSearch", { ...FILTERED, allowed_domains: ["example.com"] }],
    ["websearch-blocked-domains", "WebSearch", { ...FILTERED, blocked_domains: ["example.com", "example.org"] }],
    ["webfetch", "WebFetch", PAGE],
    ["skill", "Skill", { skill: "brew-tea" }],
    ["mcp", BOIL, MORNING],
    ["mcp-long-value", BOIL, LONG],
    ["mcp-tall-history", BOIL, TALL],
  ])("%s is the dialog of exactly its request", (name, toolName, input) => {
    expect(proven(name, toolName, input)).toBe(true);
  });

  it("reads real booleans and lists of an MCP call", () => {
    expect(proven("mcp-value-types", BOIL, { ...TYPES, pot: { size: "large", warm: false } })).toBe(false);
    const rows = screen("mcp-value-types").split("\n").filter((row) => !row.startsWith(" pot:")).join("\n");
    const shape = terminalShapeOf(BOIL, TYPES);
    expect(shape?.kind === "permission" && permissionDialogShown(rows, shape)).toBe(true);
  });

  it.each<[string, string, string, unknown]>([
    ["another query", "websearch", "WebSearch", { query: "how long to steep black tea" }],
    ["a query that is only the start", "websearch", "WebSearch", { query: "how long to steep" }],
    ["a domain filter the dialog does not show", "websearch", "WebSearch", { ...QUERY, allowed_domains: ["example.com"] }],
    ["a filter the request does not have", "websearch-allowed-domains", "WebSearch", FILTERED],
    ["blocked for allowed", "websearch-allowed-domains", "WebSearch", { ...FILTERED, blocked_domains: ["example.com"] }],
    ["another address of the same host", "webfetch", "WebFetch", { ...PAGE, url: "https://example.com/coffee" }],
    ["an address that is only the start", "webfetch", "WebFetch", { ...PAGE, url: "https://example.com/te" }],
    ["another skill", "skill", "Skill", { skill: "brew" }],
    ["another MCP tool", "mcp", "mcp__kettle__boil_milk", MORNING],
    ["another MCP server", "mcp", "mcp__teapot__boil_water", MORNING],
    ["another value", "mcp", BOIL, { ...MORNING, note: "for the evening meeting" }],
    ["fewer values than shown", "mcp", BOIL, { cups: 2 }],
    ["more values than shown", "mcp", BOIL, { ...MORNING, strong: true }],
    ["a long value that differs at its end", "mcp-long-value", BOIL, { ...LONG, note: `${LONG.note} too` }],
    ["a WebSearch request on an MCP dialog", "mcp", "WebSearch", QUERY],
    ["a skill request on a search dialog", "websearch", "Skill", { skill: "brew-tea" }],
  ])("refuses %s", (_name, fixture, toolName, input) => {
    expect(proven(fixture, toolName, input)).toBe(false);
  });

  it("refuses a command that prints the words of a search into a Bash dialog", () => {
    const bash = screen("websearch").replace(" Tool use", " Bash command");
    const shape = terminalShapeOf("WebSearch", QUERY);
    expect(shape?.kind === "permission" && permissionDialogShown(bash, shape)).toBe(false);
  });

  it.each<[string, string, unknown]>([
    ["a skill with arguments, which its dialog does not show", "Skill", { skill: "brew-tea", args: "two cups of oolong" }],
    ["a search in a mode its dialog was not seen with", "WebSearch", { query: "tea", mode: "extended" }],
    ["an MCP call without values", BOIL, {}],
    ["an MCP call with an object", BOIL, { pot: { size: "large" } }],
    ["an MCP call with an empty value of no kind", BOIL, { extra: null }],
    ["a tool whose dialog was never seen", "NotebookRead", { notebook_path: "/work/a.ipynb" }],
  ])("never types for %s", (_name, toolName, input) => {
    expect(canType(terminalShapeOf(toolName, input), "pane")).toBe(false);
  });

  it("the dialog of a skill with arguments reads like the one without", () => {
    const dialog = screen("skill-args").split(/^─{8,}$/mu).at(-1) ?? "";
    expect(dialog).toContain('Use skill "brew-tea"?');
    expect(dialog).not.toContain("oolong");
  });
});
