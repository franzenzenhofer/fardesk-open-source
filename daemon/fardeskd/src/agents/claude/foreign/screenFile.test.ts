// L-1 of the security review of 2026-12-01: the screen read of Ghostty takes a path from the clipboard. Only Ghostty's
// own screen file is read and removed: a regular file named screen.txt inside the temporary folder the script names.
// Anything else (a path the owner copied in that moment, a link, a folder) is neither read nor deleted.
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../../test/support/env.js";
import { readScreenFile } from "./screenFile.js";

function folders(): { temporary: string; outside: string } {
  const temporary = makeTempDir("fdscr-tmp-");
  return { temporary, outside: makeTempDir("fdscr-out-") };
}

/** The script's answer: its temporary folder, then the path the clipboard held. */
const answer = (temporary: string, path: string): string => `${temporary}\n${path}\n`;

describe("the screen file of Ghostty (L-1)", () => {
  it("reads Ghostty's screen.txt inside the temporary folder, also in a folder of its own there, and removes it", () => {
    const { temporary } = folders();
    const nested = join(temporary, "ghostty-abc123");
    mkdirSync(nested);
    for (const path of [join(temporary, "screen.txt"), join(nested, "screen.txt")]) {
      writeFileSync(path, "line one\n> prompt\n");
      expect(readScreenFile(answer(temporary, path))).toBe("line one\n> prompt\n");
      expect(existsSync(path)).toBe(false);
    }
  });

  it("neither reads nor deletes a file outside the temporary folder, or one with another name", () => {
    const { temporary, outside } = folders();
    const owners = join(outside, "screen.txt");
    const other = join(temporary, "notes.txt");
    writeFileSync(owners, "the owner's own file");
    writeFileSync(other, "another file");
    expect(() => readScreenFile(answer(temporary, owners))).toThrow("the clipboard did not hold the screen file of Ghostty");
    expect(() => readScreenFile(answer(temporary, other))).toThrow("the clipboard did not hold the screen file of Ghostty");
    expect(() => readScreenFile(answer(temporary, join(temporary, "..", outside.split("/").pop() ?? "", "screen.txt")))).toThrow("the clipboard did not hold the screen file of Ghostty");
    expect(readFileSync(owners, "utf8")).toBe("the owner's own file");
    expect(readFileSync(other, "utf8")).toBe("another file");
  });

  it("never follows a link named screen.txt, and refuses a folder of that name", () => {
    const { temporary, outside } = folders();
    const target = join(outside, "keep.txt");
    writeFileSync(target, "the owner's own file");
    const link = join(temporary, "screen.txt");
    symlinkSync(target, link);
    expect(() => readScreenFile(answer(temporary, link))).toThrow("the clipboard did not hold the screen file of Ghostty");
    expect(readFileSync(target, "utf8")).toBe("the owner's own file");
    const folderCase = folders();
    mkdirSync(join(folderCase.temporary, "screen.txt"));
    expect(() => readScreenFile(answer(folderCase.temporary, join(folderCase.temporary, "screen.txt")))).toThrow("the clipboard did not hold the screen file of Ghostty");
    expect(existsSync(join(folderCase.temporary, "screen.txt"))).toBe(true);
  });

  it("refuses an answer that is not a folder and an absolute path, and a clipboard text that is no path", () => {
    const { temporary } = folders();
    expect(() => readScreenFile("")).toThrow("the clipboard did not hold the screen file of Ghostty");
    expect(() => readScreenFile(answer(temporary, "screen.txt"))).toThrow("the clipboard did not hold the screen file of Ghostty");
    expect(() => readScreenFile(answer("relative", join(temporary, "screen.txt")))).toThrow("the clipboard did not hold the screen file of Ghostty");
    expect(() => readScreenFile(`${temporary}\n${join(temporary, "screen.txt")}\nextra\n`)).toThrow("the clipboard did not hold the screen file of Ghostty");
    expect(() => readScreenFile(answer(temporary, join(temporary, "screen.txt")))).toThrow("the clipboard did not hold the screen file of Ghostty");
  });
});
