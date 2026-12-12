import { appendFileSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { createAppendReader, readRange, statsOf } from "./appendReader.js";

const fileIn = (): string => join(makeTempDir("fd-append-"), "rollout.jsonl");

describe("append reader", () => {
  it("reads the whole file first, then only what was appended, and holds back a half line", () => {
    const path = fileIn();
    writeFileSync(path, "one\ntwo\n\nthr");
    const reader = createAppendReader(path);
    expect(reader.read()).toMatchObject({ lines: ["one", "two"], restarted: false });
    appendFileSync(path, "ee\nfour\n");
    expect(reader.read().lines).toEqual(["three", "four"]);
    expect(reader.read().lines).toEqual([]);
  });

  it("reads in small chunks and keeps multi-byte text whole across chunk borders", () => {
    const path = fileIn();
    writeFileSync(path, "grüße\nschön\n");
    expect(createAppendReader(path, 3).read().lines).toEqual(["grüße", "schön"]);
  });

  it("starts over when the file shrank or vanished", () => {
    const path = fileIn();
    writeFileSync(path, "aaaa\nbbbb\n");
    const reader = createAppendReader(path);
    reader.read();
    writeFileSync(path, "c\n");
    expect(reader.read()).toMatchObject({ lines: ["c"], restarted: true });
    const missing = createAppendReader(join(makeTempDir("fd-append-"), "none.jsonl"));
    expect(missing.read()).toEqual({ lines: [], restarted: false, mtimeMs: null });
  });

  it("starts over when the file was emptied (#287)", () => {
    const path = fileIn();
    writeFileSync(path, "aaaa\n");
    const reader = createAppendReader(path);
    reader.read();
    writeFileSync(path, "");
    expect(reader.read()).toMatchObject({ lines: [], restarted: true });
    expect(reader.read()).toMatchObject({ lines: [], restarted: false });
  });

  it.each([
    ["the same size", "cccc\ndddd\n"],
    ["a larger size", "cccccc\ndddddd\neeee\n"],
  ])("starts over when the file was replaced by rename with %s (#287)", (_, content) => {
    const path = fileIn();
    writeFileSync(path, "aaaa\nbbbb\n");
    const reader = createAppendReader(path);
    reader.read();
    const replacement = join(dirname(path), "replacement.jsonl");
    writeFileSync(replacement, content);
    renameSync(replacement, path);
    expect(reader.read()).toMatchObject({ lines: content.trimEnd().split("\n"), restarted: true });
    expect(reader.read()).toMatchObject({ lines: [], restarted: false });
  });

  it("loses no line when a later chunk cannot be read: the next read returns the first chunk's lines again (DSV-7)", () => {
    const path = fileIn();
    writeFileSync(path, "one\ntwo\nthree\n");
    let chunks = 0;
    const vanishOnSecond: typeof readRange = (file, from, to) => {
      chunks += 1;
      if (chunks === 2) renameSync(file, `${file}.away`);
      return readRange(file, from, to);
    };
    const reader = createAppendReader(path, 8, vanishOnSecond);
    expect(() => reader.read()).toThrow(/ENOENT/);
    renameSync(`${path}.away`, path);
    expect(reader.read()).toMatchObject({ lines: ["one", "two", "three"], restarted: false });
  });

  it("reports the write time, and fails loudly on an error that is not a missing file", () => {
    const path = fileIn();
    writeFileSync(path, "x\n");
    expect(statsOf(path)).toMatchObject({ size: 2 });
    expect(statsOf(path).mtimeMs).toBeGreaterThan(0);
    const dir = makeTempDir("fd-append-");
    mkdirSync(join(dir, "loop"));
    symlinkSync(join(dir, "loop", "b"), join(dir, "loop", "a"));
    symlinkSync(join(dir, "loop", "a"), join(dir, "loop", "b"));
    expect(() => statsOf(join(dir, "loop", "a"))).toThrow();
  });
});
