// Counts of open background launches for the background tests, built on what the daemon really uses
// (countBackgroundJobs without a process table: no shell cap).
import { countBackgroundJobs, openBackgroundLaunches } from "../../src/agents/claude/transcript/background.js";
import type { BackgroundLaunch } from "../../src/agents/claude/transcript/background.js";
import type { TranscriptLine } from "../../src/agents/claude/transcript/lineTypes.js";

/** The launches made at or after `processStartedAtMs` (null: all of them). */
export function countLaunchesSince(launches: readonly BackgroundLaunch[], processStartedAtMs: number | null): number {
  return countBackgroundJobs(launches, processStartedAtMs, null);
}

/** The launches of the transcript that are still open, made at or after `processStartedAtMs` (null: all of them). */
export function countOpenBackgroundTasks(lines: readonly TranscriptLine[], processStartedAtMs: number | null = null): number {
  return countLaunchesSince(openBackgroundLaunches(lines), processStartedAtMs);
}
