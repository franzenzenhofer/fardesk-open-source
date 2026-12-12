// Elapsed time in words follows the app's rule (FardeskStore `RelativeTimeFormat`): whole units are cut, never
// rounded, so a push and the row of the same chat name the same number (test/fixtures/words/elapsed-and-tokens.json).
import { MS_PER_MINUTE } from "./time.js";

/** Whole minutes in `ms`, at least 1. */
export function wholeMinutes(ms: number): number {
  return Math.max(1, Math.floor(ms / MS_PER_MINUTE));
}
