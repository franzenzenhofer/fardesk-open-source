import { describe, expect, it } from "vitest";
import type { RunCommand } from "../config/bind.js";
import { countShellChildren, parseProcessTable, readProcessTable } from "./processTree.js";

describe("countShellChildren", () => {
  const table = parseProcessTable([
    "100 1 ttys001 /usr/local/bin/claude",
    "101 100 ?? /bin/zsh",
    "102 100 ?? /bin/bash",
    "103 100 ?? /bin/sh",
    "104 100 ?? -zsh",
    "105 100 ?? node",
    "106 100 ?? /usr/bin/caffeinate",
    "107 100 ?? sourcekit-lsp",
    "108 101 ?? /bin/zsh",
    "200 1 ?? /bin/zsh",
  ].join("\n"));

  it("counts only direct children that are shells", () => {
    expect(countShellChildren(table, 100)).toBe(4);
  });

  it("is 0 for a process without children or an unknown pid", () => {
    expect(countShellChildren(table, 105)).toBe(0);
    expect(countShellChildren(table, 999)).toBe(0);
  });
});

const TABLE = "  1     0 ??       launchd\n 42     1 ttys001  -zsh\n";

/** A ps that answers only when told to, and counts how often it was started. */
function slowPs(): { run: RunCommand; starts: () => number; answer: () => void } {
  let starts = 0;
  let release: (() => void) | null = null;
  const run: RunCommand = async () => {
    starts += 1;
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return TABLE;
  };
  return { run, starts: () => starts, answer: () => release?.() };
}

describe("readProcessTable", () => {
  it("shares one running ps among callers that arrive while it runs", async () => {
    const ps = slowPs();
    const reads = [readProcessTable(ps.run), readProcessTable(ps.run), readProcessTable(ps.run)];
    expect(ps.starts()).toBe(1);
    ps.answer();
    const tables = await Promise.all(reads);
    expect(tables.map((table) => table.get(42)?.tty)).toEqual(["ttys001", "ttys001", "ttys001"]);
  });

  it("starts a fresh ps once the previous one has answered or failed", async () => {
    const ps = slowPs();
    const first = readProcessTable(ps.run);
    ps.answer();
    await first;
    const second = readProcessTable(ps.run);
    expect(ps.starts()).toBe(2);
    ps.answer();
    await second;
    let calls = 0;
    const failing: RunCommand = () => {
      calls += 1;
      return Promise.reject(new Error("ps did not answer within 20 s"));
    };
    await expect(readProcessTable(failing)).rejects.toThrow("did not answer");
    await expect(readProcessTable(failing)).rejects.toThrow("did not answer");
    expect(calls).toBe(2);
  });
});
