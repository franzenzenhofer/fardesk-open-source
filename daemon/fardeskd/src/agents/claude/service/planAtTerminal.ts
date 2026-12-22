// A plan that waits at the computer, answered from the phone by keys typed into Claude Code's "Ready to code?" dialog
// (#204). Never blind: the screen is read before every key, and a key goes in only while it shows the dialog of exactly
// this plan with the option the answer names. See "Plan approval" in public/docs/DAEMON.md and dialogScreen.ts.
import type { PermissionDecision, PlanChoice } from "../../../contract/schema.js";
import { FardeskError } from "../../../core/errors.js";
import { changeInField, planChoicesShown, planDialogOptions, planOption } from "../../../permissions/dialogScreen.js";
import type { PlanOption } from "../../../permissions/dialogScreen.js";
import { checkPlanDecision } from "../../../permissions/plan.js";
import type { PlanAnswer } from "../../../permissions/plan.js";
import { sleep } from "../foreign/sleep.js";
import { FIX_IT } from "./fixIt.js";
import { lookAgain } from "./lookAgain.js";

/** The screen and the keys of one terminal. `text`: words without Enter. */
export type KeyPad = {
  read(): Promise<string>;
  digit(digit: string): Promise<void>;
  enter(): Promise<void>;
  text(text: string): Promise<void>;
};

/** How many letters of the change must stand in the dialog's option before Enter sends it. */
const CHANGE_CHECK_LENGTH = 20;
/** How often the dialog is looked for after a hand-off: it may still be drawing. */
export const OFFER_TRIES = 5;

const compact = (text: string): string => text.replace(/\s+/g, "");

/** One line: the dialog's option takes no line break, and a control character would act as a key. */
export function oneLine(text: string): string {
  return text.replace(/[\s\p{Cc}]+/gu, " ").trim();
}

/**
 * The plan answer a decision is. An older app shows a plan at the computer with Allow and Deny: Allow is "Yes, manually
 * approve edits" (Claude still asks before every edit); Deny is refused, Escape's effect on this dialog is not checked.
 */
export function planAnswerOf(planChoices: readonly PlanChoice[] | undefined, decision: PermissionDecision, message: string | undefined): PlanAnswer {
  if (decision === "deny") throw new FardeskError("conflict", `Deny cannot be typed into the plan dialog: choose "Tell Claude what to change", or ${FIX_IT}`);
  if (decision === "allow_always") throw new FardeskError("conflict", `Always allow is not a choice of the plan dialog: ${FIX_IT}`);
  return checkPlanDecision(planChoices, decision === "allow" ? "approve_manual" : decision, message);
}

async function optionsOn(pad: KeyPad, mark: string): Promise<PlanOption[] | null> {
  return planDialogOptions(await pad.read(), mark);
}

/** The option selected a moment after a key, while the screen still shows this plan's dialog; null otherwise. */
async function selectedAfter(pad: KeyPad, mark: string, settleMs: number): Promise<PlanOption | null> {
  await sleep(settleMs);
  const options = await optionsOn(pad, mark).catch(() => null);
  return options?.find((option) => option.selected) ?? null;
}

/** The number key alone chooses; Enter only when the dialog still shows with this option selected. */
async function choose(pad: KeyPad, mark: string, digit: string, settleMs: number): Promise<void> {
  await pad.digit(digit);
  if ((await selectedAfter(pad, mark, settleMs))?.digit === digit) await pad.enter();
}

type Change = { mark: string; digit: string; text: string };

/**
 * True once the words show in the change field that `open` had selected: in the dialog of this plan, or, for a change so
 * long that the plan left the screen, in the same dialog's options.
 */
async function wordsShown(pad: KeyPad, change: Change, open: readonly PlanOption[], settleMs: number): Promise<boolean> {
  await sleep(settleMs);
  const screen = await pad.read().catch(() => "");
  const typed = planDialogOptions(screen, change.mark)?.find((option) => option.selected);
  const starts = typed?.digit === change.digit && compact(typed.label).startsWith(compact(change.text).slice(0, CHANGE_CHECK_LENGTH));
  return starts || changeInField(screen, open, change.text, CHANGE_CHECK_LENGTH);
}

/** "Tell Claude what to change": its key puts the cursor into the option, the words go in, Enter sends them. */
async function typeChange(pad: KeyPad, change: Change, settleMs: number): Promise<void> {
  await pad.digit(change.digit);
  await sleep(settleMs);
  const open = (await optionsOn(pad, change.mark).catch(() => null)) ?? [];
  if (open.find((option) => option.selected)?.digit !== change.digit) {
    throw new FardeskError("conflict", `the plan dialog did not open "Tell Claude what to change", so the words were not typed: ${FIX_IT}`);
  }
  await pad.text(change.text);
  if (!(await wordsShown(pad, change, open, settleMs))) {
    throw new FardeskError("conflict", `the words did not show in the plan dialog, so Enter was not pressed: ${FIX_IT}`);
  }
  await pad.enter();
}

/** Types the answer into the plan dialog of `mark`; 409 when the screen does not show it or it lacks the answer's option. */
export async function answerPlanAtTerminal(pad: KeyPad, mark: string, answer: PlanAnswer, settleMs: number): Promise<void> {
  const text = answer.choice === "revise" ? oneLine(answer.message) : "";
  if (answer.choice === "revise" && text === "") throw new FardeskError("invalid_request", "revise needs a message: tell Claude what to change");
  // The dialog may still be drawing: a few looks before the answer is refused (#444).
  const options = await lookAgain(async () => optionsOn(pad, mark), (read) => read !== null);
  if (options === null) throw new FardeskError("conflict", `the plan dialog of this request is not on the screen, so nothing was typed: ${FIX_IT}`);
  const option = planOption(options, answer.choice);
  if (option === null) throw new FardeskError("conflict", `the plan dialog at the computer does not offer this choice, so nothing was typed: ${FIX_IT}`);
  if (answer.choice === "revise") await typeChange(pad, { mark, digit: option.digit, text }, settleMs);
  else await choose(pad, mark, option.digit, settleMs);
}

/** The choices the plan dialog of `mark` shows, looked for a few times while it may still be drawing; empty when it is not there. */
export async function planChoicesOnScreen(pad: KeyPad, mark: string, waitMs: number): Promise<PlanChoice[]> {
  const options = await lookAgain(async () => optionsOn(pad, mark).catch(() => null), (read) => read !== null, { looks: OFFER_TRIES, waitMs });
  return options === null ? [] : planChoicesShown(options);
}
