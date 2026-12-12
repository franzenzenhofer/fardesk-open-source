// L-2: the question dialog of Claude Code as a tmux pane showed it (test/fixtures/screens/question-*.txt, captured from
// 2.1.333 with haiku; the question, the prompts and the folder are made up).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fixturePath } from "../../test/support/env.js";
import type { Activity } from "../contract/schema.js";
import { CANCEL_FOOTER } from "./dialogScreen.js";
import { MIN_QUESTION_MARK, emptyPromptShown, questionDialogShown, questionMarkOf } from "./questionScreen.js";
import type { QuestionMark } from "./questionScreen.js";

const screen = (name: string): string => readFileSync(fixturePath("screens", `${name}.txt`), "utf8");
type Question = Extract<Activity, { kind: "question" }>;

const KETTLE = "Which tea should the kettle brew for the morning meeting?";
const LONG = "Which tea should the kettle brew for the morning meeting in the small kitchen on the third floor?";
const question = (text: string, header?: string, options = ["Green tea", "Black tea"]): Question => ({
  id: "q1", ts: "2026-12-01T12:00:00.000Z", kind: "question", requestId: "r1", text, options, state: "terminal",
  questions: [{ text, options, multiSelect: false, ...(header === undefined ? {} : { header }) }],
});
const markOf = (text: string, header?: string): QuestionMark => {
  const mark = questionMarkOf(question(text, header));
  if (mark === null) throw new Error("no mark");
  return mark;
};
const TEA = ["Green tea", "Black tea"];

describe("questionDialogShown", () => {
  it.each([
    ["the open dialog, with its options", "question-dialog", markOf(KETTLE, "Kettle"), TEA, true],
    ["the open dialog, for Escape only (no options checked)", "question-dialog", markOf(KETTLE, "Kettle"), undefined, true],
    ["a narrow terminal: the question wraps and each line starts with a frame sign", "question-dialog-narrow", markOf(LONG, "Kettle"), TEA, true],
    ["two questions in one dialog: the first one's tab is open", "question-dialog-two-questions", markOf(KETTLE, "Kettle"), undefined, true],
    ["another question of the same header", "question-dialog", markOf("Which coffee should the machine make?", "Kettle"), TEA, false],
    ["the same question under another header", "question-dialog", markOf(KETTLE, "Teapot"), TEA, false],
    ["other options", "question-dialog", markOf(KETTLE, "Kettle"), ["Oolong", "Black tea"], false],
    ["options in another order", "question-dialog", markOf(KETTLE, "Kettle"), ["Black tea", "Green tea"], false],
    ["after the answer, a permission dialog opened: the question's words stand above it", "question-answered-permission-open", markOf(KETTLE, "Kettle"), TEA, false],
    ["the same, for Escape", "question-answered-permission-open", markOf(KETTLE, "Kettle"), undefined, false],
    ["escaped: the question's words are in the declined line, the dialog is gone", "question-escaped", markOf(KETTLE, "Kettle"), undefined, false],
    ["answered: the prompt is back", "question-answered", markOf(KETTLE, "Kettle"), undefined, false],
  ] as const)("%s", (...row) => {
    const [, file, mark, labels, expected] = row;
    expect(questionDialogShown(screen(file), mark, labels)).toBe(expected);
  });

  it("is not the dialog while it is still drawing (no footer yet) or when something stands below it", () => {
    const drawing = screen("question-dialog").split("\n").filter((line) => !CANCEL_FOOTER.test(line)).join("\n");
    expect(questionDialogShown(drawing, markOf(KETTLE, "Kettle"), TEA)).toBe(false);
    expect(questionDialogShown(`${screen("question-dialog")}\nsomething printed below\n`, markOf(KETTLE, "Kettle"), TEA)).toBe(false);
  });
});

describe("questionMarkOf", () => {
  it("takes the first question's header and words without white space, and refuses a mark too short to tell apart", () => {
    expect(markOf("Which  tea\nnow?", "Kettle")).toEqual({ header: "Kettle", question: "Whichteanow?" });
    expect(markOf(KETTLE)).toEqual({ header: "", question: KETTLE.replace(/\s/g, "") });
    expect(questionMarkOf(question("Tea?", "Kettle"))).toBeNull();
    expect(questionMarkOf(question("x".repeat(MIN_QUESTION_MARK - 1)))).toBeNull();
    expect(questionMarkOf(question("x".repeat(MIN_QUESTION_MARK)))).not.toBeNull();
  });
});

describe("emptyPromptShown", () => {
  it.each([
    ["escaped: the prompt is back and empty", "question-escaped", true],
    ["answered and done: the prompt is back", "question-answered", true],
    ["the question dialog is open", "question-dialog", false],
    ["a permission dialog is open", "question-answered-permission-open", false],
  ] as const)("%s", (_name, file, expected) => {
    expect(emptyPromptShown(screen(file))).toBe(expected);
  });

  it("is not empty when the owner's own words stand in the prompt", () => {
    const drafted = screen("question-escaped").replace(/^❯\s*$/m, "❯ my own half-written words");
    expect(emptyPromptShown(drafted)).toBe(false);
  });
});
