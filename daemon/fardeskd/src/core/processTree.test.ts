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

/** A ps that answers only when told to, and counts how often it was started. It lists `listing()` as it was when it started. */
function slowPs(listing: () => string = () => TABLE): { run: RunCommand; starts: () => number; answer: () => void } {
  let starts = 0;
  let release: (() => void) | null = null;
  const run: RunCommand = async () => {
    starts += 1;
    const listed = listing();
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return listed;
  };
  return { run, starts: () => starts, answer: () => release?.() };
}

const QUEUED_PS_TURNS = 50;

/** Lets the shared reads move on until the ps that was queued behind the running one has started; fails when none does. */
async function queuedPsStarted(ps: { starts: () => number }, count: number): Promise<void> {
  for (let turn = 0; turn < QUEUED_PS_TURNS && ps.starts() < count; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  expect(ps.starts(), "the queued ps never started").toBe(count);
}

describe("readProcessTable", () => {
  it("shares one ps among callers that arrive while another runs: never more than one running and one queued", async () => {
    const ps = slowPs();
    const first = readProcessTable(ps.run);
    const later = [readProcessTable(ps.run), readProcessTable(ps.run), readProcessTable(ps.run)];
    expect(ps.starts()).toBe(1);
    ps.answer();
    await first;
    await queuedPsStarted(ps, 2);
    ps.answer();
    const tables = await Promise.all(later);
    expect(ps.starts()).toBe(2);
    expect(tables.map((table) => table.get(42)?.tty)).toEqual(["ttys001", "ttys001", "ttys001"]);
  });

  // A chat that just moved to a new pane was not found in it: the ps that ran when the phone asked had listed the
  // processes before the pane's process started, and the screen of the chat read as "cannot be read" (j44).
  it("never answers a caller with a list taken before its call", async () => {
    let listing = TABLE;
    const ps = slowPs(() => listing);
    const before = readProcessTable(ps.run);
    listing = `${TABLE} 77    42 ttys001  claude\n`;
    const after = readProcessTable(ps.run);
    ps.answer();
    expect((await before).has(77)).toBe(false);
    await queuedPsStarted(ps, 2);
    ps.answer();
    expect((await after).get(77)?.command).toBe("claude");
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
