// What one new transcript line costs in a long live chat. The store handles every append of a tailed session, so
// this cost is paid twice a second for each busy chat. Mapping the whole chat again cost 14 ms per line at 10,000
// lines (2026-11-23); the live transcript must stay far below that. Both are timed in the same run and compared as a
// ratio, so the test holds on a busy machine.
import { describe, expect, it } from "vitest";
import { CWD, say, toolResult, toolUse, user } from "../../../../test/support/transcriptLines.js";
import { mapActivities } from "../transcript/index.js";
import type { TranscriptLine } from "../transcript/index.js";
import { createLiveTranscript } from "./liveTranscript.js";

const LONG_CHAT_LINES = 10_000;
const APPENDS = 40;
const SUMMARY_MAX_CHARS = 80;
/** One append through the live transcript must cost less than this share of mapping the whole chat again. */
const MAX_SHARE_OF_WHOLE = 1 / 3;

/** A chat like a real one: a prompt, then replies and tool calls with their results. */
function chat(lines: number): TranscriptLine[] {
  const built: TranscriptLine[] = [];
  for (let second = 0; built.length < lines; second += 4) {
    built.push(user(second, `Please do step ${second}`), say(second + 1, `Working on step ${second}.`));
    built.push(toolUse(second + 2, `tool-${second}`, "Bash", { command: `echo ${second}` }), toolResult(second + 3, `tool-${second}`, `${second}\n`));
  }
  return built.slice(0, lines);
}

function medianMs(samples: number[]): number {
  return samples.toSorted((a, b) => a - b)[Math.floor(samples.length / 2)] ?? 0;
}

function timed(work: () => unknown): number {
  const started = performance.now();
  work();
  return performance.now() - started;
}

describe("the cost of one new line in a long live chat", () => {
  it("is a small share of mapping the whole chat again", () => {
    const lines = chat(LONG_CHAT_LINES);
    const live = createLiveTranscript({ cwd: CWD, summaryMaxChars: SUMMARY_MAX_CHARS });
    live.apply(lines);
    const liveSamples: number[] = [];
    const wholeSamples: number[] = [];
    for (let index = 0; index < APPENDS; index += 1) {
      lines.push(say(1_000_000 + index, `Appended line ${index}.`));
      liveSamples.push(timed(() => live.apply(lines)));
      wholeSamples.push(timed(() => mapActivities(lines, { cwd: CWD })));
    }
    const liveMs = medianMs(liveSamples);
    const wholeMs = medianMs(wholeSamples);
    process.stdout.write(`append cost at ${LONG_CHAT_LINES} lines: live ${liveMs.toFixed(3)} ms, whole mapping ${wholeMs.toFixed(3)} ms\n`);
    expect(liveMs).toBeLessThan(wholeMs * MAX_SHARE_OF_WHOLE);
  });
});
