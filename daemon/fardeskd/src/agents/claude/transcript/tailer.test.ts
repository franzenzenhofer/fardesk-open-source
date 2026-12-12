import { appendFileSync, chmodSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir, sleep, waitUntil } from "../../../../test/support/env.js";
import { makeTempFile, titleLine } from "../../../../test/support/transcriptLines.js";
import { createLogger } from "../../../core/log.js";
import type { TranscriptLine } from "./lineTypes.js";
import { createTailer } from "./tailer.js";

const SLOW_POLL_MS = 60_000;
const FAST_POLL_MS = 10;
const WATCH_ONLY_POLL_MS = 5_000;
// macOS file events need a moment after the watch starts before they report appends.
const WATCH_SETTLE_MS = 100;

function collector(): { batches: TranscriptLine[][]; onLines: (lines: TranscriptLine[]) => void } {
  const batches: TranscriptLine[][] = [];
  return {
    batches,
    onLines: (lines): void => {
      batches.push(lines);
    },
  };
}

const titles = (lines: TranscriptLine[]): string[] => lines.map((line) => (line.type === "title" ? line.title : line.type));

describe("createTailer", () => {
  it("reads the whole existing file once, without announcing it as new lines", () => {
    const path = makeTempFile(`${titleLine("a")}\n${JSON.stringify({ type: "attachment" })}\n\nnot json\n${titleLine("b")}\n`);
    const seen = collector();
    const tailer = createTailer({ path, pollMs: SLOW_POLL_MS, onLines: seen.onLines });
    expect(titles(tailer.lines())).toEqual(["a", "b"]);
    expect(seen.batches).toEqual([]);
    tailer.close();
  });

  it("reads a big file in pieces smaller than a line and still gets every line, also with multi-byte text", () => {
    const names = Array.from({ length: 30 }, (_, index) => `titel-äöü-${index}`);
    const path = makeTempFile(names.map((name) => `${titleLine(name)}\n`).join(""));
    const tailer = createTailer({ path, pollMs: SLOW_POLL_MS, onLines: () => undefined, chunkBytes: 17 });
    expect(titles(tailer.lines())).toEqual(names);
    tailer.close();
  });

  it("reads only the appended bytes on every poll and announces non-empty batches", () => {
    const path = makeTempFile(`${titleLine("a")}\n`);
    const seen = collector();
    const tailer = createTailer({ path, pollMs: SLOW_POLL_MS, onLines: seen.onLines });
    tailer.poll();
    expect(seen.batches).toEqual([]);
    appendFileSync(path, `${titleLine("b")}\n${titleLine("c")}\n`);
    tailer.poll();
    expect(seen.batches.map(titles)).toEqual([["b", "c"]]);
    expect(titles(tailer.lines())).toEqual(["a", "b", "c"]);
    appendFileSync(path, `${JSON.stringify({ type: "attachment" })}\n`);
    tailer.poll();
    expect(seen.batches).toHaveLength(1);
    tailer.close();
  });

  it("keeps an incomplete last line buffered until its newline arrives", () => {
    const path = makeTempFile("");
    const seen = collector();
    const tailer = createTailer({ path, pollMs: SLOW_POLL_MS, onLines: seen.onLines });
    const whole = titleLine("half");
    appendFileSync(path, whole.slice(0, 10));
    tailer.poll();
    expect(tailer.lines()).toEqual([]);
    appendFileSync(path, `${whole.slice(10)}\n${titleLine("next").slice(0, 5)}`);
    tailer.poll();
    expect(titles(tailer.lines())).toEqual(["half"]);
    appendFileSync(path, `${titleLine("next").slice(5)}\n`);
    tailer.poll();
    // A piece parsed before its newline would be dropped as broken JSON: both lines whole prove it waited.
    expect(titles(tailer.lines())).toEqual(["half", "next"]);
    tailer.close();
  });

  it("keeps an incomplete line that was already there when it started", () => {
    const whole = titleLine("late");
    const path = makeTempFile(`${titleLine("a")}\n${whole.slice(0, 12)}`);
    const tailer = createTailer({ path, pollMs: SLOW_POLL_MS, onLines: () => undefined });
    expect(titles(tailer.lines())).toEqual(["a"]);
    appendFileSync(path, `${whole.slice(12)}\n`);
    tailer.poll();
    expect(titles(tailer.lines())).toEqual(["a", "late"]);
    tailer.close();
  });

  it("does not split a multi-byte character written in two halves", () => {
    const path = makeTempFile("");
    const tailer = createTailer({ path, pollMs: SLOW_POLL_MS, onLines: () => undefined });
    const bytes = Buffer.from(`${titleLine("café ✓")}\n`, "utf8");
    const cut = bytes.indexOf(0xc3) + 1;
    appendFileSync(path, bytes.subarray(0, cut));
    tailer.poll();
    appendFileSync(path, bytes.subarray(cut));
    tailer.poll();
    expect(titles(tailer.lines())).toEqual(["café ✓"]);
    tailer.close();
  });

  it("resets and re-reads when the file shrinks", () => {
    const path = makeTempFile(`${titleLine("old one")}\n${titleLine("old two")}\n`);
    const seen = collector();
    const tailer = createTailer({ path, pollMs: SLOW_POLL_MS, onLines: seen.onLines });
    writeFileSync(path, `${titleLine("new")}\n`);
    tailer.poll();
    expect(titles(tailer.lines())).toEqual(["new"]);
    expect(seen.batches.map(titles)).toEqual([["new"]]);
    tailer.close();
  });

  it("drops a partial line when the file shrinks", () => {
    const path = makeTempFile(`${titleLine("a")}\n${titleLine("partial").slice(0, 8)}`);
    const tailer = createTailer({ path, pollMs: SLOW_POLL_MS, onLines: () => undefined });
    writeFileSync(path, `${titleLine("b")}\n`);
    tailer.poll();
    expect(titles(tailer.lines())).toEqual(["b"]);
    tailer.close();
  });

  it("tolerates a file that does not exist yet and one that is deleted", () => {
    const path = makeTempFile("", "later.jsonl");
    rmSync(path);
    const seen = collector();
    const tailer = createTailer({ path, pollMs: SLOW_POLL_MS, onLines: seen.onLines });
    tailer.poll();
    expect(tailer.lines()).toEqual([]);
    writeFileSync(path, `${titleLine("born")}\n`);
    tailer.poll();
    expect(titles(tailer.lines())).toEqual(["born"]);
    rmSync(path);
    tailer.poll();
    expect(tailer.lines()).toEqual([]);
    writeFileSync(path, `${titleLine("reborn")}\n`);
    tailer.poll();
    expect(titles(tailer.lines())).toEqual(["reborn"]);
    expect(seen.batches.map(titles)).toEqual([["born"], [], ["reborn"]]);
    tailer.close();
  });

  it("tells its consumer when the file was emptied, also though no line is left (#287)", () => {
    const path = makeTempFile(`${titleLine("old one")}\n${titleLine("old two")}\n`);
    const seen = collector();
    const tailer = createTailer({ path, pollMs: SLOW_POLL_MS, onLines: seen.onLines });
    writeFileSync(path, "");
    tailer.poll();
    expect(tailer.lines()).toEqual([]);
    expect(seen.batches).toEqual([[]]);
    tailer.poll();
    expect(seen.batches).toEqual([[]]);
    tailer.close();
  });

  it.each([
    ["the same size", "new one", "new two"],
    ["a larger size", "a much longer new one", "a much longer new two"],
  ])("reads a file replaced by rename with %s from its start (#287)", (_, first, second) => {
    const path = makeTempFile(`${titleLine("old one")}\n${titleLine("old two")}\n`);
    const seen = collector();
    const tailer = createTailer({ path, pollMs: SLOW_POLL_MS, onLines: seen.onLines });
    const replacement = join(dirname(path), "replacement.jsonl");
    writeFileSync(replacement, `${titleLine(first)}\n${titleLine(second)}\n`);
    renameSync(replacement, path);
    tailer.poll();
    expect(titles(tailer.lines())).toEqual([first, second]);
    expect(seen.batches.map(titles)).toEqual([[first, second]]);
    tailer.close();
  });

  it("keeps following when its folder cannot be searched for a while, and logs that once (#286)", async () => {
    const path = makeTempFile(`${titleLine("a")}\n`);
    const seen = collector();
    const logs: string[] = [];
    const tailer = createTailer({ path, pollMs: FAST_POLL_MS, onLines: seen.onLines, log: createLogger((line) => logs.push(line), () => new Date()) });
    chmodSync(dirname(path), 0o600);
    try {
      await waitUntil(() => logs.length > 0);
      await sleep(FAST_POLL_MS * 5);
    } finally {
      chmodSync(dirname(path), 0o700);
    }
    appendFileSync(path, `${titleLine("b")}\n`);
    await waitUntil(() => seen.batches.length === 1);
    expect(seen.batches.map(titles)).toEqual([["b"]]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatch(/"msg":"transcript_follow_failed".*EACCES/);
    tailer.close();
  });

  it("follows the file on its own timer until closed", async () => {
    const path = makeTempFile(`${titleLine("a")}\n`);
    const seen = collector();
    const tailer = createTailer({ path, pollMs: FAST_POLL_MS, onLines: seen.onLines });
    appendFileSync(path, `${titleLine("b")}\n`);
    await waitUntil(() => seen.batches.length === 1);
    tailer.close();
    appendFileSync(path, `${titleLine("c")}\n`);
    await sleep(FAST_POLL_MS * 6);
    expect(seen.batches.map(titles)).toEqual([["b"]]);
  });

  it("announces an appended line at once through the file watcher, long before the next poll", async () => {
    const path = makeTempFile(`${titleLine("a")}\n`);
    const seen = collector();
    const tailer = createTailer({ path, pollMs: WATCH_ONLY_POLL_MS, onLines: seen.onLines });
    await sleep(WATCH_SETTLE_MS);
    const started = Date.now();
    appendFileSync(path, `${titleLine("b")}\n`);
    await waitUntil(() => seen.batches.length === 1);
    expect(Date.now() - started).toBeLessThan(WATCH_ONLY_POLL_MS / 10);
    expect(seen.batches.map(titles)).toEqual([["b"]]);
    tailer.close();
  });

  it("starts watching a file that appears after the tailer, on the next interval tick", async () => {
    const path = makeTempFile("", "born-later.jsonl");
    rmSync(path);
    const seen = collector();
    const tailer = createTailer({ path, pollMs: FAST_POLL_MS, onLines: seen.onLines });
    writeFileSync(path, `${titleLine("born")}\n`);
    await waitUntil(() => seen.batches.length === 1);
    tailer.close();
  });

  it("fails loudly when the path is a directory", () => {
    expect(() => createTailer({ path: makeTempDir(), pollMs: SLOW_POLL_MS, onLines: () => undefined })).toThrow(/EISDIR/);
  });

  it("fails loudly when the file cannot be inspected for any reason other than not existing", () => {
    const notADirectory = makeTempFile("x");
    expect(() => createTailer({ path: `${notADirectory}/child.jsonl`, pollMs: SLOW_POLL_MS, onLines: () => undefined })).toThrow(/ENOTDIR/);
  });
});
