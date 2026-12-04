// The wait of the real-model tests for the Claude Code binary (test/support/owned.ts): a file that is there but cannot
// start (half written during an update) does not count as installed.
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../../test/support/env.js";
import { claudeStarts } from "../../../../test/support/owned.js";

function fileIn(name: string, content: string): string {
  const path = join(makeTempDir(), name);
  writeFileSync(path, content);
  chmodSync(path, 0o755);
  return path;
}

describe("the wait for the Claude Code binary", () => {
  it("says no when the file is not there", () => {
    expect(claudeStarts(join(makeTempDir(), "claude"))).toBe(false);
  });

  it("says no when the file is there and cannot start", () => {
    expect(claudeStarts(fileIn("claude", "\u0000\u0001 half of a binary"))).toBe(false);
  });

  it("says yes when the file answers its version", () => {
    expect(claudeStarts(fileIn("claude", "#!/bin/sh\necho 1.0.0\n"))).toBe(true);
  });
});
