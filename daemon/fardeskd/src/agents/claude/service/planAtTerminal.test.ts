// The plan dialog answered by keys (#204), against the screens captured from Claude Code 2.1.333 (test/fixtures/screens).
// A fake key pad draws the next screen as the real dialog did after each key, and records every key.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fixturePath } from "../../../../test/support/env.js";
import { FardeskError } from "../../../core/errors.js";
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
function dialogPad(options: { ghostty?: boolean; deaf?: boolean; first?: string } = {}): Pad {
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
    text: options.ghostty === true ? null : text,
    textAndEnter: async (typed): Promise<void> => {
      keys.push(`text+enter:${typed}`);
      return Promise.resolve();
    },
  };
}

async function refusal(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
  } catch (error) {
    if (error instanceof FardeskError) return `${error.code}: ${error.message}`;
    throw error;
  }
  return "no refusal";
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

  it("in Ghostty, where words only go in with Enter, types them after the field was seen open", async () => {
    const pad = dialogPad({ ghostty: true });
    await answerPlanAtTerminal(pad, MARK, { choice: "revise", message: "use black tea" }, 1);
    expect(pad.keys).toEqual(["digit:3", "text+enter:use black tea"]);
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
