// A Bash dialog taller than the terminal whose top cannot be read (Claude Code's fullscreen renderer keeps no history,
// #255): proven by the end of its command instead. Screens from Claude Code 2.1.334 (haiku), pane 100 x 30, fullscreen:
// test/fixtures/screens/permission-tall-bash-fullscreen.txt and the two dialogs of two Bash calls made in parallel,
// which Claude Code shows one after the other (permission-tall-bash-parallel-*-fullscreen.txt).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fixturePath } from "../../test/support/env.js";
import { TAIL_LENGTH, tallCommandShown } from "./screenReach.js";

const screen = (name: string): string => readFileSync(fixturePath("screens", `${name}.txt`), "utf8");
const lines = (name: string): string[] => screen(name).replace(/\n$/u, "").split("\n");
const text = (rows: readonly string[]): string => `${rows.join("\n")}\n`;
const heredoc = (rows: readonly string[]): string => ["python3 - <<'PY'", ...rows, "PY"].join("\n");
const numbered = (count: number, line: (number: string) => string): string[] => Array.from({ length: count }, (_, index) => line(String(index + 1).padStart(3, "0")));

const TEA = heredoc(numbered(104, (n) => `print("tea report line ${n}: the kettle is warm and the cups are ready")`));
const FIRST = heredoc(numbered(60, (n) => `print("first job line ${n}: sorting the tea cups by colour")`));
const SECOND = heredoc(numbered(60, (n) => `print("second job line ${n}: counting the spoons in the drawer")`));

describe("tallCommandShown: the open Bash dialog, cut at the top, ends with exactly this command", () => {
  it("recognises the dialog of a command of 106 lines from its last lines", () => {
    expect(tallCommandShown(screen("permission-tall-bash-fullscreen"), TEA)).toBe(true);
  });

  it("tells two parallel calls apart: each screen shows only its own command's end", () => {
    expect(tallCommandShown(screen("permission-tall-bash-parallel-first-fullscreen"), FIRST)).toBe(true);
    expect(tallCommandShown(screen("permission-tall-bash-parallel-first-fullscreen"), SECOND)).toBe(false);
    expect(tallCommandShown(screen("permission-tall-bash-parallel-second-fullscreen"), SECOND)).toBe(true);
    expect(tallCommandShown(screen("permission-tall-bash-parallel-second-fullscreen"), FIRST)).toBe(false);
  });

  it("refuses a command that differs in one sign of its end, or that is only the end of the one shown", () => {
    expect(tallCommandShown(screen("permission-tall-bash-fullscreen"), TEA.replace("line 100: the kettle", "line 100: the kettIe"))).toBe(false);
    expect(tallCommandShown(screen("permission-tall-bash-fullscreen"), TEA.split("\n").slice(-6).join("\n"))).toBe(false);
  });

  it("needs a long end: a terminal that shows fewer than the minimum of the command's signs proves nothing", () => {
    const rows = lines("permission-tall-bash-fullscreen");
    const short = rows.slice(-14);
    const visible = short.filter((row) => row.startsWith(" │")).join("").replace(/[\s│]/gu, "");
    expect(visible.length).toBeLessThan(TAIL_LENGTH);
    expect(tallCommandShown(text(short), TEA)).toBe(false);
  });

  it("is not for a dialog that fits (no count of lines above): the dialog's own top decides there", () => {
    const fits = lines("permission-tall-bash-fullscreen").filter((row) => !row.includes("more lines"));
    expect(tallCommandShown(text(fits), TEA)).toBe(false);
  });

  it("refuses when anything but command rows stands above the end: a frame, or a line of the chat", () => {
    const rows = lines("permission-tall-bash-fullscreen");
    expect(tallCommandShown(text(["─".repeat(100), ...rows.slice(1)]), TEA)).toBe(false);
    expect(tallCommandShown(text(["⏺ Bash(python3 - <<'PY')", ...rows.slice(1)]), TEA)).toBe(false);
    const dashed = rows.findIndex((row) => row.startsWith("╌"));
    expect(tallCommandShown(text([...rows.slice(0, dashed + 1), "  ⎿  Running…", ...rows.slice(dashed + 1)]), TEA)).toBe(false);
  });

  it("refuses when the chat or the prompt box stands below the options: the dialog is gone", () => {
    const rows = lines("permission-tall-bash-fullscreen");
    expect(tallCommandShown(text([...rows.slice(0, -2), "─".repeat(100), "❯ ", rows.at(-2) ?? "", rows.at(-1) ?? ""]), TEA)).toBe(false);
  });

  it("is only the Bash dialog: a file's dialog whose content ends the same way is not it", () => {
    const rows = lines("permission-tall-write-fullscreen");
    const content = numbered(150, (n) => `Line ${n}: green tea, black tea, white tea, oolong; the kettle sings at ninety degrees.`).join("\n");
    expect(tallCommandShown(text(rows), content)).toBe(false);
  });

  it("refuses an empty command and an empty screen", () => {
    expect(tallCommandShown(screen("permission-tall-bash-fullscreen"), "")).toBe(false);
    expect(tallCommandShown("", TEA)).toBe(false);
  });
});
