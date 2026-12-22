// A dialog of Claude Code that no request describes (the chat waits, "dialog open"), read from its terminal so the phone
// can show its own words (#255). Screens from Claude Code 2.1.334 (haiku), pane 100 x 30: the model picker (classic and
// fullscreen), the notice of bypass mode at start, the folder trust question, and a permission dialog.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fixturePath } from "../../test/support/env.js";
import { MAX_DIALOG_CHARS, pointedDialogOf, screenDialogOf, startQuestionOf } from "./screenDialog.js";

const screen = (name: string): string => readFileSync(fixturePath("screens", `${name}.txt`), "utf8");

const MODEL_CHOICES = [
  { digit: "1", label: "Default (recommended) Sonnet 5.5 · Efficient for routine tasks" },
  { digit: "2", label: "Sonnet Sonnet 5.5 · Efficient for routine tasks" },
  { digit: "3", label: "Fable Fable 5.2 · Most capable for your hardest and longest-running tasks" },
  { digit: "4", label: "Opus Opus 5.5 · Best for everyday, complex tasks" },
  { digit: "5", label: "Haiku ✔ Haiku 5.5 · Fastest for quick answers" },
];

describe("screenDialogOf", () => {
  it.each(["dialog-model-picker", "dialog-model-picker-fullscreen"])("%s: the dialog's own words, from below its top rule to its footer, and its numbered choices", (name) => {
    const dialog = screenDialogOf(screen(name));
    expect(dialog?.choices).toEqual(MODEL_CHOICES);
    expect(dialog?.text.split("\n")[0]).toBe("Select model");
    expect(dialog?.text).toContain("Your pick is the default for new sessions. For other models, use --model.");
    expect(dialog?.text.split("\n").at(-1)).toBe("s to use this session only · Enter to save · Esc to cancel");
    // Nothing of the chat above the dialog: not the banner, not the prompt that opened it.
    expect(dialog?.text).not.toContain("/model");
    expect(dialog?.text).not.toContain("Claude Code v");
  });

  it("gives the same id for the same words, wherever the dialog stands, and another id when one word differs", () => {
    const classic = screenDialogOf(screen("dialog-model-picker"));
    const full = screenDialogOf(screen("dialog-model-picker-fullscreen"));
    expect(classic?.id).toMatch(/^[0-9a-f]{64}$/);
    expect(full?.id).toBe(classic?.id);
    const other = screenDialogOf(screen("dialog-model-picker").replace("Fastest for quick answers", "Fastest for short answers"));
    expect(other?.id).not.toBe(classic?.id);
  });

  it.each([
    ["dialog-bypass-warning-fullscreen", "Yes, I accept"], ["dialog-trust-folder", "Yes, I trust this folder"],
    ["dialog-trust-folder-2.1.355", "Yes, I trust this folder"], ["dialog-trust-folder-narrow-2.1.355", "Yes, I trust this folder"],
  ])("%s: options without numbers are choices too, counted from the top", (name, yes) => {
    const dialog = screenDialogOf(screen(name));
    expect(dialog?.choices).toEqual([{ digit: "1", label: "No, exit" }, { digit: "2", label: yes }]);
    expect(dialog?.text).toContain(yes);
  });

  it("offers no choices without numbers when Enter does not confirm one of them, or no option is pointed at", () => {
    const text = screen("dialog-trust-folder-2.1.355");
    expect(screenDialogOf(text.replace("enter to confirm · ", "space to toggle · "))?.choices).toEqual([]);
    expect(screenDialogOf(text.replace("❯ No, exit", "  No, exit"))?.choices).toEqual([]);
  });

  it("reads a footer in lower case that names only Enter (#571)", () => {
    const lower = screen("dialog-model-picker").replace("Enter to save · Esc to cancel", "enter to save");
    expect(screenDialogOf(lower)?.choices).toEqual(MODEL_CHOICES);
  });

  it("reads a permission dialog too (the route answers it only when no request describes it)", () => {
    const dialog = screenDialogOf(screen("question-answered-permission-open"));
    expect(dialog?.choices.map((choice) => choice.digit)).toEqual(["1", "2", "3", "4"]);
    expect(dialog?.text).toContain("touch kettle-ready.txt");
  });

  it("is null without a dialog at the bottom: the empty prompt, a chat answered and gone", () => {
    expect(screenDialogOf(screen("question-answered"))).toBeNull();
    expect(screenDialogOf(screen("permission-tall-bash-escaped-history"))).toBeNull();
    expect(screenDialogOf("")).toBeNull();
  });

  it("is null when something of the chat stands inside the dialog or below its footer", () => {
    const lines = screen("dialog-model-picker").split("\n");
    const footer = lines.findIndex((line) => line.includes("Enter to save"));
    expect(screenDialogOf([...lines.slice(0, footer), "  ⎿  Running…", ...lines.slice(footer)].join("\n"))).toBeNull();
    expect(screenDialogOf([...lines.slice(0, footer + 1), "⏺ Done."].join("\n"))).toBeNull();
  });

  it("offers no choices when the numbers are not 1, 2, 3 ... in order, or no option is selected", () => {
    const text = screen("dialog-model-picker");
    expect(screenDialogOf(text.replace("    3. Fable", "    7. Fable"))?.choices).toEqual([]);
    expect(screenDialogOf(text.replace("  ❯ 5. Haiku", "    5. Haiku"))?.choices).toEqual([]);
  });

  it("offers no choices when the dialog is too long to show whole: the phone must see all of it before a key is typed", () => {
    const lines = screen("dialog-model-picker").split("\n");
    const top = lines.findIndex((line) => line.startsWith("────"));
    const long = [...lines.slice(0, top + 1), ...Array.from({ length: 60 }, () => `  ${"tea ".repeat(24)}`), ...lines.slice(top + 1)].join("\n");
    const dialog = screenDialogOf(long);
    expect(dialog?.choices).toEqual([]);
    expect(dialog?.text.length).toBeLessThanOrEqual(MAX_DIALOG_CHARS);
    expect(dialog?.cut).toBe(true);
  });
});

describe("pointedDialogOf: a dialog answered by moving its pointer", () => {
  const text = screen("dialog-trust-folder-2.1.355");
  const moved = text.replace("❯ No, exit", "  No, exit").replace("  Yes, I trust", "❯ Yes, I trust");

  it("says where the pointer stands, and gives the same frame wherever it stands", () => {
    expect(pointedDialogOf(text)).toMatchObject({ labels: ["No, exit", "Yes, I trust this folder"], pointed: 0 });
    expect(pointedDialogOf(moved)).toMatchObject({ pointed: 1 });
    expect(pointedDialogOf(moved)?.frame).toBe(pointedDialogOf(text)?.frame);
    expect(pointedDialogOf(text.replace("kettle", "teapot"))?.frame).not.toBe(pointedDialogOf(text)?.frame);
  });

  it("is null for a dialog with numbers and for a screen without a dialog", () => {
    expect(pointedDialogOf(screen("dialog-model-picker"))).toBeNull();
    expect(pointedDialogOf("")).toBeNull();
  });
});

describe("startQuestionOf: what Claude Code asks before a chat exists", () => {
  it.each([
    ["dialog-trust-folder", "trust this folder"], ["dialog-trust-folder-2.1.355", "trust this folder"], ["dialog-trust-folder-narrow-2.1.355", "trust this folder"],
    ["dialog-bypass-warning-fullscreen", "accept Bypass Permissions mode"],
  ])("%s: %s", (name, asks) => {
    expect(startQuestionOf(screen(name))).toBe(asks);
  });

  it.each(["dialog-model-picker", "permission-websearch", "question-answered"])("%s: nothing", (name) => {
    expect(startQuestionOf(screen(name))).toBeNull();
  });
});
