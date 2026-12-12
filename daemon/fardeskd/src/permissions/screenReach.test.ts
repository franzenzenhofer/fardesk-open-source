// A dialog taller than the terminal (#254). The original screens came from Claude Code 2.1.334 (haiku) in a tmux pane of
// 100 x 30 (test/fixtures/screens/*-tall-*.txt): `*-history.txt` is `capture-pane -p -S -<n>` with the classic renderer,
// whose last 30 lines are the screen; `*-fullscreen.txt` is the screen of the fullscreen renderer, which keeps nothing
// above it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fixturePath } from "../../test/support/env.js";
import { TALL_BASH_COMMAND } from "../../test/support/tallBashCommand.js";
import { CANCEL_FOOTER, permissionDialogShown, planDialogOptions, planMark } from "./dialogScreen.js";
import type { PermissionMark } from "./dialogScreen.js";
import { QUESTION_MARK_LENGTH, questionDialogShown } from "./questionScreen.js";
import { linesAboveScreen, screenWithReach, tallCommandShown } from "./screenReach.js";

const ROWS = 30;
const CWD = "/Users/dev/projects/kettle";
const BASH: PermissionMark = { mark: "python3 - <<'PY'", match: "line" };
const BASH_EOF: PermissionMark = { mark: "python3 - <<'EOF'", match: "line" };
const WRITE: PermissionMark = { mark: `${CWD}/notes.txt`, match: "path" };
const CUPS = Array.from({ length: 60 }, (_, index) => `cup ${index + 1} wants a calm warm drink`).join(", ");
const QUESTION_TEXT = `Which tea should the kettle brew for the morning meeting, given that ${CUPS}?`;
const QUESTION = { header: "Kettle", question: QUESTION_TEXT.replace(/\s+/g, "").slice(0, QUESTION_MARK_LENGTH) };
const PLAN_MARK = planMark("# Tea morning plan\n\n1. Step 01: put cup number 1 next to the kettle and label it with a tea name.\n");
const RULE = "─".repeat(100);

const linesOf = (name: string): string[] => readFileSync(fixturePath("screens", `${name}.txt`), "utf8").replace(/\n$/u, "").split("\n");
const text = (lines: readonly string[]): string => `${lines.join("\n")}\n`;
/** What `capture-pane -p` shows: the last 30 lines. */
const screenOf = (lines: readonly string[]): string => text(lines.slice(-ROWS));
/** What `capture-pane -p -S -<above>` shows: `above` lines of history, then the screen. */
const historyOf = (lines: readonly string[], above: number): string => text(lines.slice(-(ROWS + above)));
/** The screen with the lines its dialog reaches up into, read the way the daemon reads a tmux pane. */
function reached(lines: readonly string[]): string | null {
  const screen = screenOf(lines);
  return screenWithReach(screen, historyOf(lines, linesAboveScreen(screen) + 1));
}

describe("linesAboveScreen: Claude Code's \"↑ N more lines\" right above the dialog's footer", () => {
  it.each([
    ["permission-tall-bash-history", 92],
    ["permission-tall-write-history", 133],
    ["question-tall-history", 4],
    ["plan-tall-history", 67],
    ["permission-tall-bash-fullscreen", 91],
    ["permission-tall-write-fullscreen", 132],
    ["question-tall-fullscreen", 3],
    ["plan-tall-fullscreen", 0],
    ["question-dialog", 0],
    ["question-answered-permission-open", 0],
    ["plan-approved-write-asks", 0],
  ])("%s: %i", (name, above) => {
    expect(linesAboveScreen(screenOf(linesOf(name)))).toBe(above);
  });

  it("counts only a line right above the last line with text: the same words higher up are not the dialog's count", () => {
    const lines = linesOf("question-dialog");
    const moved = [...lines.slice(0, 3), " ↑ 40 more lines", ...lines.slice(3)];
    expect(linesAboveScreen(text(moved))).toBe(0);
  });
});

describe("screenWithReach", () => {
  it("is the screen with exactly the lines above it that the dialog reaches into, and one more", () => {
    const lines = linesOf("permission-tall-bash-history");
    const shown = reached(lines)?.split("\n") ?? [];
    expect(shown).toHaveLength(ROWS + 92 + 1 + 1);
    expect(shown[1]).toBe(RULE);
    expect(shown[2]).toBe(" Bash command");
  });

  it("is null when the history holds less (the fullscreen renderer keeps none): the top is not read", () => {
    const screen = text(linesOf("permission-tall-bash-fullscreen"));
    expect(screenWithReach(screen, screen)).toBeNull();
    const lines = linesOf("permission-tall-bash-history");
    expect(screenWithReach(screenOf(lines), historyOf(lines, 50))).toBeNull();
  });

  it("is null when the screen changed between the two reads", () => {
    const lines = linesOf("permission-tall-bash-history");
    const later = [...lines.slice(0, -2), "   4. No, and tell Claude what to do differently", lines.at(-1) ?? ""];
    expect(screenWithReach(screenOf(lines), historyOf(later, 93))).toBeNull();
  });
});

it("recognises the cut Bash command with Claude Code 2.1.341's lowercase cancel footer", () => {
  const screen = text(linesOf("permission-tall-bash-fullscreen-2.1.341"));
  expect(tallCommandShown(screen.replace("esc to cancel", "Esc to cancel"), TALL_BASH_COMMAND)).toBe(true);
  expect(tallCommandShown(screen, TALL_BASH_COMMAND)).toBe(true);
});

describe("a dialog taller than the terminal is recognised with the lines it reaches up into (#254)", () => {
  it("a Bash command of 106 lines: its top frame and first line are above the screen", () => {
    const lines = linesOf("permission-tall-bash-history");
    expect(permissionDialogShown(screenOf(lines), BASH)).toBe(false);
    expect(permissionDialogShown(reached(lines) ?? "", BASH)).toBe(true);
  });

  it("the dialog a chat in bypass mode still shows under the read block, with its reason below the command", () => {
    const lines = linesOf("permission-bypass-read-block-history");
    expect(linesAboveScreen(screenOf(lines))).toBe(87);
    expect(permissionDialogShown(screenOf(lines), BASH_EOF)).toBe(false);
    expect(permissionDialogShown(reached(lines) ?? "", BASH_EOF)).toBe(true);
  });

  it("a new file of 150 lines: its path is above the screen", () => {
    const lines = linesOf("permission-tall-write-history");
    expect(permissionDialogShown(screenOf(lines), WRITE, CWD)).toBe(false);
    expect(permissionDialogShown(reached(lines) ?? "", WRITE, CWD)).toBe(true);
    expect(permissionDialogShown(reached(lines) ?? "", { mark: `${CWD}/lib/notes.txt`, match: "path" }, CWD)).toBe(false);
  });

  it("a question of 2,000 characters: its tab line and first words are above the screen", () => {
    const lines = linesOf("question-tall-history");
    expect(questionDialogShown(screenOf(lines), QUESTION, ["Green tea", "Black tea"])).toBe(false);
    expect(questionDialogShown(reached(lines) ?? "", QUESTION, ["Green tea", "Black tea"])).toBe(true);
  });

  it("a plan of 80 lines: \"Ready to code?\" and the plan's first line are above the screen", () => {
    const lines = linesOf("plan-tall-history");
    expect(planDialogOptions(screenOf(lines), PLAN_MARK)).toBeNull();
    expect(planDialogOptions(reached(lines) ?? "", PLAN_MARK)?.map((option) => option.label)).toEqual(["Yes, and use auto mode", "Yes, manually approve edits", "Tell Claude what to change"]);
  });

  it("the fullscreen renderer draws a plan in a box that scrolls on its own: its top stays on the screen", () => {
    expect(planDialogOptions(text(linesOf("plan-tall-fullscreen")), PLAN_MARK)).not.toBeNull();
  });

  it.each(["permission-tall-bash-fullscreen", "permission-tall-write-fullscreen", "question-tall-fullscreen"])("%s: the fullscreen renderer keeps no lines above, so nothing is recognised", (name) => {
    const screen = text(linesOf(name));
    expect(permissionDialogShown(screen, BASH)).toBe(false);
    expect(permissionDialogShown(screen, WRITE, CWD)).toBe(false);
    expect(questionDialogShown(screen, QUESTION)).toBe(false);
  });
});

describe("what does not pass, also with the lines above the screen (M-1)", () => {
  it("another request's words above the dialog: the prompt that asked for it holds the same command", () => {
    // The chat's prompt above the dialog shows the command too ("  python3 - <<'PY'"), and its first words.
    const lines = linesOf("permission-tall-bash-history");
    const whole = text(lines);
    expect(permissionDialogShown(whole, { mark: "Run exactly this Bash command with the Bash tool", match: "line" })).toBe(false);
    expect(permissionDialogShown(reached(lines) ?? "", { mark: "Run exactly this Bash command with the Bash tool", match: "line" })).toBe(false);
  });

  it("a whole dialog printed by an earlier command above the real one, for another command", () => {
    const lines = linesOf("permission-tall-bash-history");
    const top = lines.indexOf(RULE);
    const fake = [RULE, " Bash command", "", " rm -rf build", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No"];
    const printed = [...lines.slice(0, top), ...fake, ...lines.slice(top)];
    const rm: PermissionMark = { mark: "rm -rf build", match: "line" };
    expect(permissionDialogShown(text(printed), rm)).toBe(false);
    expect(permissionDialogShown(reached(printed) ?? "", rm)).toBe(false);
  });

  it("a dialog that was answered and whose top stayed in the history: the screen shows the prompt again", () => {
    const lines = linesOf("permission-tall-bash-escaped-history");
    expect(linesAboveScreen(screenOf(lines))).toBe(0);
    expect(permissionDialogShown(text(lines), BASH)).toBe(false);
  });

  it("a dialog a command printed into the chat after the real one was answered: the chat and the prompt stand below it", () => {
    // The command's output is shown below its tool-call line: a rule, the command's first line, the question, "1. Yes".
    const lines = linesOf("permission-tall-bash-escaped-history");
    const interrupted = lines.findIndex((line) => line.includes("Interrupted"));
    const output = ["  ⎿  tea", `     ${RULE.slice(0, 90)}`, "     python3 - <<'PY'", "     Do you want to proceed?", "     ❯ 1. Yes"];
    const printed = [...lines.slice(0, interrupted + 1), ...output, ...lines.slice(interrupted + 1)];
    expect(permissionDialogShown(text(printed), BASH)).toBe(false);
  });

  it("a made-up count above a dialog that fits changes nothing: its own top frame on the screen decides", () => {
    const lines = linesOf("question-answered-permission-open");
    const footer = lines.findLastIndex((line) => CANCEL_FOOTER.test(line));
    const faked = [...lines.slice(0, footer), " ↑ 12 more lines", ...lines.slice(footer)];
    expect(linesAboveScreen(text(faked))).toBe(12);
    expect(permissionDialogShown(text(faked), { mark: "touch kettle-ready.txt", match: "line" })).toBe(true);
    expect(permissionDialogShown(text(faked), { mark: "Which tea should the kettle brew", match: "line" })).toBe(false);
  });
});
