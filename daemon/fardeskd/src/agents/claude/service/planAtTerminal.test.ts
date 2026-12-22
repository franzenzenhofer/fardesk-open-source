// The plan dialog answered by keys (#204), against the screens captured from Claude Code 2.1.333 (test/fixtures/screens).
// A fake key pad draws the next screen as the real dialog did after each key, and records every key.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fixturePath } from "../../../../test/support/env.js";
import { rejected } from "../../../../test/support/errors.js";
import { planMark } from "../../../permissions/dialogScreen.js";
import { answerPlanAtTerminal, oneLine, planAnswerOf, planChoicesOnScreen } from "./planAtTerminal.js";
import type { KeyPad } from "./planAtTerminal.js";
import type { PlanAnswer } from "../../../permissions/plan.js";

const screen = (name: string): string => readFileSync(fixturePath("screens", `${name}.txt`), "utf8");
const MARK = planMark("1. Create `tea.txt` in the project folder with the Write tool.");
const OPEN = screen("plan-dialog");
const CHANGE = screen("plan-dialog-change-selected");

type Pad = KeyPad & { keys: string[] };

/** Behaves like the real dialog: 1 and 2 choose at once, 3 opens the change field, typed words replace its label. */
function dialogPad(options: { deaf?: boolean; first?: string } = {}): Pad {
  const keys: string[] = [];
  let shown = options.first ?? OPEN;
  let words = "";
  const text = async (typed: string): Promise<void> => {
    keys.push(`text:${typed}`);
    words += typed;
    if (!options.deaf) shown = CHANGE.replace("❯ 3. Tell Claude what to change", `❯ 3. ${words}`);
    return Promise.resolve();
  };
  return {
    keys,
    read: async (): Promise<string> => Promise.resolve(shown),
    digit: async (digit): Promise<void> => {
      keys.push(`digit:${digit}`);
      if (options.deaf !== true) shown = digit === "3" ? CHANGE : screen("plan-approved-write-asks");
      return Promise.resolve();
    },
    enter: async (): Promise<void> => {
      keys.push("enter");
      shown = "";
      return Promise.resolve();
    },
    text,
  };
}

async function refusal(work: () => Promise<unknown>): Promise<string> {
  const error = await rejected(work);
  return `${error.code}: ${error.message}`;
}

describe("answering the plan dialog at the computer", () => {
  it("approves with the option's number alone when the dialog closes on it", async () => {
    const pad = dialogPad();
    await answerPlanAtTerminal(pad, MARK, { choice: "approve_manual" }, 1);
    expect(pad.keys).toEqual(["digit:2"]);
    const auto = dialogPad();
    await answerPlanAtTerminal(auto, MARK, { choice: "approve_auto" }, 1);
    expect(auto.keys).toEqual(["digit:1"]);
  });

  it("presses Enter after the number only when the same dialog still shows with that option selected", async () => {
    const stuck = dialogPad({ deaf: true });
    await answerPlanAtTerminal(stuck, MARK, { choice: "approve_auto" }, 1);
    expect(stuck.keys).toEqual(["digit:1", "enter"]);
    const otherSelected = dialogPad({ deaf: true });
    await answerPlanAtTerminal(otherSelected, MARK, { choice: "approve_manual" }, 1);
    expect(otherSelected.keys).toEqual(["digit:2"]);
  });

  it("types a change: its number, the words on one line, a check that they show, then Enter", async () => {
    const pad = dialogPad();
    await answerPlanAtTerminal(pad, MARK, { choice: "revise", message: "use black\ntea   instead" }, 1);
    expect(pad.keys).toEqual(["digit:3", "text:use black tea instead", "enter"]);
  });

  type Refused = { pad: Pad; mark: string; answer: PlanAnswer; message: string; keys: string[] };
  it.each<[string, Refused]>([
    ["the dialog of another plan", { pad: dialogPad(), mark: planMark("# Paint the fence"), answer: { choice: "approve_manual" }, message: "conflict: the plan dialog of this request is not on the screen", keys: [] }],
    ["no dialog on the screen", { pad: dialogPad({ first: screen("plan-approved-write-asks") }), mark: MARK, answer: { choice: "approve_manual" }, message: "conflict: the plan dialog of this request is not on the screen", keys: [] }],
    ["a choice the dialog does not show", { pad: dialogPad(), mark: MARK, answer: { choice: "approve_bypass" }, message: "conflict: the plan dialog at the computer does not offer this choice", keys: [] }],
    ["a change of only white space", { pad: dialogPad(), mark: MARK, answer: { choice: "revise", message: " \n " }, message: "invalid_request: revise needs a message", keys: [] }],
    ["a change field that does not open", { pad: dialogPad({ deaf: true }), mark: MARK, answer: { choice: "revise", message: "x" }, message: "conflict: the plan dialog did not open", keys: ["digit:3"] }],
  ])("refuses %s and types no further", async (_name, { pad, mark, answer, message, keys }) => {
    expect(await refusal(async () => answerPlanAtTerminal(pad, mark, answer, 1))).toContain(message);
    expect(pad.keys).toEqual(keys);
  });

  it("does not press Enter when the typed words do not show in the dialog", async () => {
    const pad = dialogPad();
    pad.text = async (typed): Promise<void> => {
      pad.keys.push(`text:${typed}`);
      return Promise.resolve();
    };
    expect(await refusal(async () => answerPlanAtTerminal(pad, MARK, { choice: "revise", message: "use black tea" }, 1))).toContain("Enter was not pressed");
    expect(pad.keys).toEqual(["digit:3", "text:use black tea"]);
  });
});

describe("what the phone may send for a plan at the computer", () => {
  const offered = ["approve_auto", "approve_manual", "revise"] as const;

  it("reads Allow of an older app as approve and keep asking for edits, and refuses Deny and Always allow", async () => {
    expect(planAnswerOf(offered, "allow", undefined)).toEqual({ choice: "approve_manual" });
    expect(await refusal(async () => Promise.resolve(planAnswerOf(offered, "deny", undefined)))).toContain("conflict: Deny cannot be typed");
    expect(await refusal(async () => Promise.resolve(planAnswerOf(offered, "allow_always", undefined)))).toContain("conflict: Always allow");
    expect(await refusal(async () => Promise.resolve(planAnswerOf(offered, "approve_bypass", undefined)))).toContain("invalid_request");
    expect(await refusal(async () => Promise.resolve(planAnswerOf(offered, "revise", undefined)))).toContain("invalid_request: revise needs a message");
  });

  it("lists the choices the dialog shows, and none when it is not on the screen", async () => {
    expect(await planChoicesOnScreen(dialogPad(), MARK, 1)).toEqual(["approve_auto", "approve_manual", "revise"]);
    expect(await planChoicesOnScreen(dialogPad({ first: "" }), MARK, 1)).toEqual([]);
  });

  it("puts a change on one line without control characters", () => {
    expect(oneLine("a\tb\r\n\u001b[2Jc  ")).toBe("a b [2Jc");
  });
});

/**
 * The dialogs of 2.1.355 (plan-change-field-fullscreen.txt, plan-paste-*.txt), pane 80 x 24. Each capture session wrote
 * its own plan; all of them start with "Context:".
 */
const LONG_MARK = planMark("**Context:**");
const repeated = (count: number): string => Array.from({ length: count }, () => "use black tea and warm the cups first,").join(" ");
const STEPS = Array.from({ length: 60 }, (_, index) => `step ${String(index + 1).padStart(2, "0")}: warm the cups before the green tea is poured`).join(" ");
const SHORT = "use black tea instead of green tea";

/** A dialog whose change field, open and empty on `field`, shows `after` once the words went in. */
function capturedPad(field: string, after: string): Pad {
  const keys: string[] = [];
  let shown = screen(field);
  return {
    keys,
    read: async (): Promise<string> => Promise.resolve(shown),
    digit: async (digit): Promise<void> => { keys.push(`digit:${digit}`); return Promise.resolve(); },
    enter: async (): Promise<void> => { keys.push("enter"); return Promise.resolve(); },
    text: async (): Promise<void> => { keys.push("text"); shown = screen(after); return Promise.resolve(); },
  };
}

/** The words go in, the field shows `after`, and Enter follows. */
async function expectSent(after: string, message: string): Promise<void> {
  const pad = capturedPad("plan-change-field-fullscreen", after);
  await answerPlanAtTerminal(pad, LONG_MARK, { choice: "revise", message }, 1);
  expect(pad.keys).toEqual(["digit:3", "text", "enter"]);
}

describe("a change pasted into the plan dialog, as Claude Code 2.1.355 drew it", () => {
  it.each<[string, string, string]>([
    ["one line", "plan-paste-one-line", SHORT],
    ["600 characters", "plan-paste-long-line-history", repeated(20).slice(0, 600)],
    ["3,000 characters", "plan-paste-sixty-joined-history", STEPS],
    ["12,000 characters", "plan-paste-huge-line-history", repeated(320)],
  ])("is shown as typed, so Enter follows: %s", async (_name, after, message) => {
    await expectSent(after, message);
  });

  it("is never collapsed to a placeholder: six pasted lines stand in the field whole", () => {
    const shown = screen("plan-paste-six-lines");
    for (let step = 1; step <= 6; step += 1) expect(shown).toContain(`step 0${String(step)}: warm the cups`);
    expect(shown).not.toContain("Pasted");
  });

  it.each<[string, string, string]>([
    ["600 characters", "plan-paste-long-line-fullscreen", repeated(20).slice(0, 600)],
    ["12,000 characters, which push the plan off the screen", "plan-paste-huge-line-fullscreen", repeated(320)],
  ])("sends it in the fullscreen renderer: %s", async (_name, after, message) => {
    await expectSent(after, message);
  });

  it("presses no Enter when the field holds other words than the ones typed", async () => {
    const pad = capturedPad("plan-change-field-fullscreen", "plan-paste-huge-line-fullscreen");
    const message = repeated(320).replace("use black tea", "use green tea");
    expect(await refusal(async () => answerPlanAtTerminal(pad, LONG_MARK, { choice: "revise", message }, 1))).toContain("Enter was not pressed");
    expect(pad.keys).toEqual(["digit:3", "text"]);
  });

  it("types nothing when the field already holds words: the option is found by its empty words only", async () => {
    const pad = capturedPad("plan-paste-long-line-fullscreen", "plan-paste-huge-line-fullscreen");
    expect(await refusal(async () => answerPlanAtTerminal(pad, LONG_MARK, { choice: "revise", message: repeated(320) }, 1))).toContain("does not offer this choice");
    expect(pad.keys).toEqual([]);
  });
});
