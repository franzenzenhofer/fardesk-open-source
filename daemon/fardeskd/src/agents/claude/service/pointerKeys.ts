// Chooses an option of a dialog whose options carry no numbers ("❯ No, exit", "Yes, I trust this folder"): the pointer is
// moved with the arrow keys and Enter confirms. Never blind: Enter is pressed only when two reads in a row show the same
// dialog with the pointer on the wanted option, so a key still on its way cannot move it away underneath.
import { FardeskError } from "../../../core/errors.js";
import { pointedDialogOf, screenDialogOf } from "../../../permissions/screenDialog.js";
import type { PointedDialog } from "../../../permissions/screenDialog.js";
import { sleep } from "../foreign/sleep.js";

export type PointerPad = { read(): Promise<string>; move(direction: "up" | "down"): Promise<void>; enter(): Promise<void> };
/** The dialog as the phone showed it (`id`, ScreenDialog), and the choice counted from the top ("1" is the first). */
export type PointedChoice = { id: string; digit: string };

/** The wait after a key: Claude Code draws a moved pointer within it, and loses keys that come faster. */
export const POINTER_SETTLE_MS = 400;
/** Keys sent at most: some are lost while the dialog is being drawn. */
const MAX_MOVES = 20;

const moved = (message: string): FardeskError => new FardeskError("conflict", `${message}, so nothing was confirmed: look at it again, or answer it at the computer`);

async function look(pad: PointerPad, frame: string): Promise<PointedDialog> {
  const dialog = pointedDialogOf(await pad.read());
  if (dialog?.frame !== frame) throw moved("the dialog on the screen changed");
  return dialog;
}

export async function confirmPointed(pad: PointerPad, { id, digit }: PointedChoice, settleMs: number = POINTER_SETTLE_MS): Promise<void> {
  const screen = await pad.read();
  const first = pointedDialogOf(screen);
  const wanted = Number(digit) - 1;
  if (first === null || screenDialogOf(screen)?.id !== id || first.labels[wanted] === undefined) throw moved("the screen does not show the dialog the phone showed");
  let at = first.pointed;
  let steady = false;
  for (let keys = 0; !(steady && at === wanted);) {
    if (at !== wanted) {
      if (keys >= MAX_MOVES) throw moved("the pointer of the dialog did not move");
      await pad.move(wanted > at ? "down" : "up");
      keys += 1;
    }
    await sleep(settleMs);
    const { pointed } = await look(pad, first.frame);
    steady = pointed === at;
    at = pointed;
  }
  await pad.enter();
}
