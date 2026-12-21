// A terminal dialog may still be drawing when the phone's answer arrives, or a status line may have moved it: a screen
// that does not show the dialog is read again a few times before the answer is refused (#444).
import { sleep } from "../foreign/sleep.js";

/** How often a screen is looked at before it is said not to show the dialog. */
export const SCREEN_LOOKS = 4;
/** The wait between two looks: with `SCREEN_LOOKS` the screen gets about 3 seconds. */
export const SCREEN_LOOK_MS = 1000;

export type Looking = { looks?: number; waitMs?: number };

/** The first read that `isGood`, else the last read. A read that throws ends the looking at once. */
export async function lookAgain<T>(read: () => Promise<T>, isGood: (read: T) => boolean, { looks = SCREEN_LOOKS, waitMs = SCREEN_LOOK_MS }: Looking = {}): Promise<T> {
  for (let tried = 1; ; tried += 1) {
    const latest = await read();
    if (isGood(latest) || tried >= looks) return latest;
    await sleep(waitMs);
  }
}
