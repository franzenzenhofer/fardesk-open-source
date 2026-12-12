// Whole transcript lines into the lines the feed keeps: one loop for the follower and the session store.
import { createParseStats, parseLine } from "./lineSchema.js";
import type { ParseStats, TranscriptLine } from "./lineTypes.js";

/** The kept lines of `rawLines` in their order; blank, broken and unneeded lines are dropped and counted in `stats`. */
export function parseLines(rawLines: readonly string[], stats: ParseStats = createParseStats()): TranscriptLine[] {
  return rawLines.flatMap((raw) => {
    const line = parseLine(raw, stats);
    return line === null ? [] : [line];
  });
}
