import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../../test/support/env.js";
import { SESSIONS_DIR, REGISTRY_FILE, TRANSCRIPT_FILE, sessionsDirOf } from "./layout.js";
import { parseJsonOrUndefined, readByteRange } from "./files.js";

describe("parseJsonOrUndefined", () => {
  it("parses JSON and answers undefined for text that is not JSON, such as a half-written file", () => {
    expect(parseJsonOrUndefined('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonOrUndefined('{"pid":')).toBeUndefined();
    expect(parseJsonOrUndefined("")).toBeUndefined();
  });
});

describe("readByteRange", () => {
  const file = (): string => {
    const path = join(makeTempDir(), "bytes.txt");
    writeFileSync(path, "0123456789");
    return path;
  };

  it("reads from inclusive to exclusive and stops at the end of a shorter file", () => {
    const path = file();
    expect(readByteRange(path, 2, 5).toString()).toBe("234");
    expect(readByteRange(path, 7, 100).toString()).toBe("789");
    expect(readByteRange(path, 4, 4).length).toBe(0);
  });

  it("fails loudly for a file that is not there", () => {
    expect(() => readByteRange(join(makeTempDir(), "missing"), 0, 1)).toThrow(/ENOENT/);
  });
});

describe("the Claude home layout", () => {
  it("names registry and transcript files the way Claude Code writes them", () => {
    expect(REGISTRY_FILE.test("4242.json")).toBe(true);
    expect(REGISTRY_FILE.test("notes.json")).toBe(false);
    expect(TRANSCRIPT_FILE.exec("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jsonl")?.[1]).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    expect(TRANSCRIPT_FILE.test("notes.jsonl")).toBe(false);
    expect(sessionsDirOf("/home")).toBe(join("/home", SESSIONS_DIR));
  });
});
