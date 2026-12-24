// The live transcript freezes settled history. Whatever it freezes, its rows must equal the mapping of the whole
// transcript at every step: checked on every transcript fixture, fed in small pieces with tiny tail limits so that
// many cuts happen.
import { readdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createClaudeHome } from "../../../../test/support/claudeHome.js";
import { fixturePath, waitUntil } from "../../../../test/support/env.js";
import { LIVE_ID, quietStoreDeps } from "../../../../test/support/storeDeps.js";
import { createSessionStore } from "../../../sessions/store.js";
import { CWD, readFixture, say, toolResult, toolUse, user } from "../../../../test/support/transcriptLines.js";
import type { Activity } from "../../../contract/schema.js";
import { finishedToolCalls, mapActivities, parseLine, summarise } from "../transcript/index.js";
import type { TranscriptLine } from "../transcript/index.js";
import { createLiveTranscript } from "./liveTranscript.js";
import type { TailLimits } from "./liveTranscript.js";

const SUMMARY_MAX_CHARS = 80;
const TINY_TAIL: TailLimits = { max: 6, keep: 2 };
const FIXTURES = readdirSync(fixturePath("transcripts")).filter((name) => name.endsWith(".jsonl")).map((name) => name.replace(/\.jsonl$/, ""));
/** Piece sizes the lines arrive in, cycled: single lines and small bursts. */
const PIECES = [1, 3, 1, 2, 5, 1];

function linesOf(fixture: string): TranscriptLine[] {
  return readFixture(fixture).flatMap((raw) => {
    const line = parseLine(raw);
    return line === null ? [] : [line];
  });
}

/** Feeds the lines piece by piece and checks rows, summary, changes and finished calls against the whole mapping each time. */
function expectSameAsWhole(lines: readonly TranscriptLine[], tail: TailLimits): void {
  const live = createLiveTranscript({ cwd: CWD, summaryMaxChars: SUMMARY_MAX_CHARS, tail });
  const seen = new Map<string, Activity>();
  const finished: string[] = [];
  let fed = 0;
  for (let step = 0; fed < lines.length; step += 1) {
    fed = Math.min(lines.length, fed + (PIECES[step % PIECES.length] ?? 1));
    const soFar = lines.slice(0, fed);
    const change = live.apply(soFar);
    const whole = mapActivities(soFar, { cwd: CWD });
    expect(live.activities()).toEqual(whole);
    expect(live.summary()).toEqual(summarise(soFar, SUMMARY_MAX_CHARS));
    for (const activity of change.changed) seen.set(activity.id, activity);
    expect(whole.map((activity) => seen.get(activity.id))).toEqual(whole);
    finished.push(...change.finished.map((call) => call.id));
  }
  expect(finished.toSorted()).toEqual(finishedToolCalls(lines).map((call) => call.id).toSorted());
}

describe("the live transcript against the whole mapping", () => {
  it.each(FIXTURES)("fixture %s gives the same rows, summary and finished calls at every step", (fixture) => {
    expectSameAsWhole(linesOf(fixture), TINY_TAIL);
  });

  it("holds for a long chat with many turns, also with the real limits", () => {
    const lines: TranscriptLine[] = [];
    for (let second = 0; lines.length < 1500; second += 5) {
      lines.push(user(second, `Step ${second}`), toolUse(second + 1, `read-${second}`, "Read", { file_path: `/work/project/file-${second}.ts` }));
      lines.push(toolResult(second + 2, `read-${second}`, "content"), toolUse(second + 3, `bash-${second}`, "Bash", { command: `echo ${second}` }), toolResult(second + 4, `bash-${second}`, "ok"));
    }
    // Every step maps the whole chat again, so the time grows with the square of the length: the tiny limits cut every
    // few lines and need no 1,500 of them, the real ones cut three times in 1,500.
    expectSameAsWhole(lines.slice(0, 400), TINY_TAIL);
    expectSameAsWhole(lines, { max: 600, keep: 200 });
  });

  it("starts over when the lines it is given are fewer than before (the transcript was rewritten)", () => {
    const first: TranscriptLine[] = [];
    for (let second = 0; first.length < 40; second += 3) first.push(user(second, `Old ${second}`), say(second + 1, `Old reply ${second}`));
    const live = createLiveTranscript({ cwd: CWD, summaryMaxChars: SUMMARY_MAX_CHARS, tail: TINY_TAIL });
    live.apply(first);
    const rewritten = [user(0, "New start"), say(1, "New reply")];
    live.apply(rewritten);
    expect(live.activities()).toEqual(mapActivities(rewritten, { cwd: CWD }));
    expect(live.summary()).toEqual(summarise(rewritten, SUMMARY_MAX_CHARS));
  });

  it("starts over when the source was replaced by as many lines or more, after old rows were frozen (#287)", () => {
    const chat = (word: string, count: number): TranscriptLine[] => {
      const lines: TranscriptLine[] = [];
      for (let second = 0; lines.length < count; second += 3) lines.push(user(second, `${word} ${second}`), say(second + 1, `${word} reply ${second}`));
      return lines;
    };
    const live = createLiveTranscript({ cwd: CWD, summaryMaxChars: SUMMARY_MAX_CHARS, tail: TINY_TAIL });
    live.apply(chat("Old", 40));
    const replaced = chat("New", 44);
    live.apply(replaced);
    expect(live.activities()).toEqual(mapActivities(replaced, { cwd: CWD }));
    expect(live.summary()).toEqual(summarise(replaced, SUMMARY_MAX_CHARS));
  });

  it("leaves no old row in the feed of a live chat whose transcript was emptied, through the real store (#287)", async () => {
    const home = createClaudeHome();
    const { path } = home.addTranscript({ fixture: "01-simple-session", sessionId: LIVE_ID });
    home.addRegistry({ fixture: "busy", sessionId: LIVE_ID });
    const store = createSessionStore(quietStoreDeps(home.dir));
    try {
      expect(store.activities(LIVE_ID).length).toBeGreaterThan(0);
      writeFileSync(path, "");
      await waitUntil(() => store.activities(LIVE_ID).length === 0);
    } finally {
      store.close();
      home.dispose();
    }
  });

  it("does not freeze a part in which a tool call still waits for its result, and picks it up when the result arrives late", () => {
    const lines: TranscriptLine[] = [user(0, "Start the long job"), toolUse(1, "long-job", "Bash", { command: "sleep 600" })];
    for (let second = 2; second < 40; second += 2) lines.push(user(second, `Meanwhile ${second}`), say(second + 1, `Noted ${second}.`));
    lines.push(toolResult(100, "long-job", "done"));
    for (let second = 102; second < 140; second += 2) lines.push(user(second, `Afterwards ${second}`), say(second + 1, `Done ${second}.`));
    expectSameAsWhole(lines, TINY_TAIL);
  });
});
