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
const SNACKS = "Which snacks should go with the morning tea?";

/** What the row says, the fixture's screen, the card's mark, its options (undefined: for Escape only), and the answer. */
type ShownRow = [name: string, file: string, mark: QuestionMark, labels: readonly string[] | undefined, expected: boolean];
const expectShown = (...[, file, mark, labels, expected]: ShownRow): void => {
  expect(questionDialogShown(screen(file), mark, labels)).toBe(expected);
};

describe("questionDialogShown", () => {
  it.each<ShownRow>([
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
  ])("%s", expectShown);

  it("is not the dialog while it is still drawing (no footer yet)", () => {
    const drawing = screen("question-dialog").split("\n").filter((line) => !CANCEL_FOOTER.test(line)).join("\n");
    expect(questionDialogShown(drawing, markOf(KETTLE, "Kettle"), TEA)).toBe(false);
  });

  // #444: Claude Code may draw a mode line or a hint below the footer; the dialog is still the open one.
  it("is the dialog with a status line or two below its footer", () => {
    const mark = markOf(KETTLE, "Kettle");
    expect(questionDialogShown(`${screen("question-dialog")}\n  ⏵⏵ accept edits on (shift+tab to cycle)\n`, mark, TEA)).toBe(true);
    expect(questionDialogShown(`${screen("question-dialog")}\n  something printed below\n  and another hint\n`, mark, TEA)).toBe(true);
  });

  it("is not the dialog when the prompt box, a chat line or a pile of lines stands below the footer (it was answered)", () => {
    const mark = markOf(KETTLE, "Kettle");
    const rule = "─".repeat(80);
    expect(questionDialogShown(`${screen("question-dialog")}\n${rule}\n❯\n${rule}\n`, mark, TEA)).toBe(false);
    expect(questionDialogShown(`${screen("question-dialog")}\n⏺ The kettle brews green tea.\n`, mark, TEA)).toBe(false);
    expect(questionDialogShown(`${screen("question-dialog")}\n${"noise\n".repeat(7)}`, mark, TEA)).toBe(false);
  });
});

// #571: Claude Code 2.1.354 draws the title "Ask · Kettle" (several questions: "Ask  Kettle   Snacks   Submit") instead of
// the boxes, and its footer in lower case.
describe("questionDialogShown, the layout of Claude Code 2.1.354", () => {
  it.each<ShownRow>([
    ["one question, with its options", "question-dialog-2.1.354", markOf(KETTLE, "Kettle"), TEA, true],
    ["one question, for Escape only", "question-dialog-2.1.354", markOf(KETTLE, "Kettle"), undefined, true],
    ["a narrow terminal", "question-dialog-narrow-2.1.354", markOf(LONG, "Kettle"), TEA, true],
    ["two questions: the first one is open", "question-dialog-two-questions-2.1.354", markOf(KETTLE, "Kettle"), undefined, true],
    ["two questions: the second one is open, the card is about the first", "question-dialog-second-tab-2.1.354", markOf(KETTLE, "Kettle"), undefined, false],
    ["a multiple choice, for Escape", "question-dialog-multi-select-2.1.354", markOf(SNACKS, "Snacks"), undefined, true],
    ["a multiple choice is never answered by one number", "question-dialog-multi-select-2.1.354", markOf(SNACKS, "Snacks"), ["Biscuits", "Fruit"], false],
    ["the cursor stands in the free text option: a number would become text", "question-dialog-free-text-2.1.354", markOf(KETTLE, "Kettle"), TEA, false],
    ["another question", "question-dialog-2.1.354", markOf("Which coffee should the machine make?", "Kettle"), TEA, false],
    ["another header", "question-dialog-2.1.354", markOf(KETTLE, "Teapot"), TEA, false],
    ["options in another order", "question-dialog-2.1.354", markOf(KETTLE, "Kettle"), ["Black tea", "Green tea"], false],
    ["escaped: the dialog is gone", "question-escaped-2.1.354", markOf(LONG, "Kettle"), undefined, false],
  ])("%s", expectShown);

  it("needs the title right below the rule: words of the chat that start with Ask are no dialog", () => {
    const moved = screen("question-dialog-2.1.354").replace(/^(─+)$/mu, "$1\n  some other words");
    expect(questionDialogShown(moved, markOf(KETTLE, "Kettle"), TEA)).toBe(false);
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
    ["escaped in Claude Code 2.1.354", "question-escaped-2.1.354", true],
    ["the question dialog of Claude Code 2.1.354 is open", "question-dialog-2.1.354", false],
    ["a permission dialog is open", "question-answered-permission-open", false],
  ] as const)("%s", (_name, file, expected) => {
    expect(emptyPromptShown(screen(file))).toBe(expected);
  });

  it("is not empty when the owner's own words stand in the prompt", () => {
    const drafted = screen("question-escaped").replace(/^❯\s*$/m, "❯ my own half-written words");
    expect(emptyPromptShown(drafted)).toBe(false);
  });
});

describe("a list of options the terminal has no room for (Claude Code 2.1.355: \"↓ 2 more\")", () => {
  const asked = { header: "Direction", question: "Whichdirectiondoyoupick?Eachoptiondescribesthetypicalclimateinthatdirection." };
  const names = ["North", "East", "South", "West"];

  it.each(["question-options-hidden-2.1.355", "question-options-hidden-narrow-2.1.355"])("%s: the shown options and the count of the hidden ones prove the request", (name) => {
    expect(questionDialogShown(screen(name), asked, names)).toBe(true);
  });

  it("refuses other options, another order, and a count that does not fit", () => {
    const text = screen("question-options-hidden-2.1.355");
    expect(questionDialogShown(text, asked, ["North", "West", "South", "East"])).toBe(false);
    expect(questionDialogShown(text, asked, ["North", "East", "South"])).toBe(false);
    expect(questionDialogShown(text, asked, [...names, "Up"])).toBe(false);
    expect(questionDialogShown(text.replace("↓ 2 more", "↓ 3 more"), asked, names)).toBe(false);
  });
});
