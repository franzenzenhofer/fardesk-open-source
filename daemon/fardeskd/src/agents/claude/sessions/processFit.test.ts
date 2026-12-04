import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../../test/support/env.js";
import { readClaudeRegistry } from "./claudeRegistry.js";
import type { LiveProcess } from "./claudeRegistry.js";
import { START_TOLERANCE_MS, createClaudeProcessCheck, fitsRegistryRecord, readProcessFacts } from "./processFit.js";
import type { ProcessFacts } from "./processFit.js";

const START_MS = Date.parse("2026-11-25T10:00:00.000Z");
const YEAR_MS = 365 * 24 * 3_600_000;

const facts = (command: string, startedAtMs = START_MS): ProcessFacts => ({ info: { pid: 4242, ppid: 1, tty: "ttys001", command }, startedAtMs });
const record = (startedAt: number): Pick<LiveProcess, "startedAt"> => ({ startedAt });

describe("fitsRegistryRecord", () => {
  it("accepts a claude process, or a runtime that runs it, that started when the file says", () => {
    expect(fitsRegistryRecord(facts("/Users/someone/.local/bin/claude"), record(START_MS + 3_000))).toBe(true);
    expect(fitsRegistryRecord(facts("/usr/local/bin/node"), record(START_MS))).toBe(true);
  });

  it("refuses a pid that is not running, an unrelated program, and a start that does not fit", () => {
    expect(fitsRegistryRecord(null, record(START_MS))).toBe(false);
    expect(fitsRegistryRecord(facts("/Applications/Safari.app/Contents/MacOS/Safari"), record(START_MS))).toBe(false);
    expect(fitsRegistryRecord(facts("/usr/local/bin/claude", START_MS + START_TOLERANCE_MS + 1_000), record(START_MS))).toBe(false);
    expect(fitsRegistryRecord(facts("/usr/local/bin/claude", START_MS), record(START_MS + START_TOLERANCE_MS + 1_000))).toBe(false);
  });
});

describe("a record that names the process start (#228)", () => {
  const LATE = START_MS + 6 * 60_000;
  const utcText = "Wed Nov 25 10:00:00 2026";

  it("fits a chat whose session started minutes after its process, by the process start in UTC", () => {
    expect(fitsRegistryRecord(facts("/bin/claude"), { startedAt: LATE })).toBe(false);
    expect(fitsRegistryRecord(facts("/bin/claude"), { startedAt: LATE, procStart: utcText })).toBe(true);
  });

  it("accepts the same text as local time, and one second of difference", () => {
    const local = Date.parse(utcText);
    expect(fitsRegistryRecord(facts("/bin/claude", local + 1_000), { startedAt: LATE, procStart: utcText })).toBe(true);
  });

  it("refuses another process start, an unreadable text and an unrelated program", () => {
    expect(fitsRegistryRecord(facts("/bin/claude", START_MS + 5 * 3_600_000 + 7_000), { startedAt: LATE - YEAR_MS, procStart: utcText })).toBe(false);
    expect(fitsRegistryRecord(facts("/bin/claude"), { startedAt: LATE, procStart: "not a date" })).toBe(false);
    expect(fitsRegistryRecord(facts("/Applications/Safari.app/Contents/MacOS/Safari"), { startedAt: LATE, procStart: utcText })).toBe(false);
  });

  it("falls back to the session start when the process start does not match or is null", () => {
    expect(fitsRegistryRecord(facts("/bin/claude"), { startedAt: START_MS + 3_000, procStart: null })).toBe(true);
    expect(fitsRegistryRecord(facts("/bin/claude"), { startedAt: START_MS + 3_000, procStart: "Thu Jan 1 00:00:00 2026" })).toBe(true);
  });
});

describe("createClaudeProcessCheck", () => {
  const live: LiveProcess = { pid: 4242, sessionId: "s", cwd: "/work", status: "idle", name: null, kind: "interactive", entrypoint: "cli", tmux: null, messagingSocketPath: null, waitingFor: null, startedAt: START_MS, updatedAt: START_MS };

  it("reads the process once while it keeps fitting, and again while it does not", () => {
    let reads = 0;
    const check = createClaudeProcessCheck(() => { reads += 1; return reads === 1 ? null : facts("/bin/claude"); });
    expect([check(live), check(live), check(live)]).toEqual([false, true, true]);
    expect(reads).toBe(2);
  });
});

describe("the real process table", () => {
  const ownStartMs = Date.now() - process.uptime() * 1000;

  it("tells this very process: running, and started when it started", () => {
    const own = readProcessFacts(process.pid);
    expect(own?.info.pid).toBe(process.pid);
    expect(Math.abs((own?.startedAtMs ?? 0) - ownStartMs)).toBeLessThan(START_TOLERANCE_MS);
  });

  it("is null for a pid that does not run", () => {
    expect(readProcessFacts(2 ** 22 + 12_345)).toBeNull();
  });

  it("reads the start of a process on a machine that runs in another language (the month of December is \"Dez\" in German)", () => {
    // 2026-12-01: on a machine in German no chat counted as running any more and no new chat could start, because the
    // start time came as "Di Dez  1 ..." and that is no date. The daemon now asks in the C locale.
    const before = { LC_ALL: process.env["LC_ALL"], LANG: process.env["LANG"] };
    process.env["LC_ALL"] = "de_DE.UTF-8";
    process.env["LANG"] = "de_DE.UTF-8";
    try {
      const own = readProcessFacts(process.pid);
      expect(own).not.toBeNull();
      expect(Math.abs((own?.startedAtMs ?? 0) - Date.now())).toBeLessThan(86_400_000);
    } finally {
      for (const [key, value] of Object.entries(before)) {
        if (value === undefined) Reflect.deleteProperty(process.env, key);
        else process.env[key] = value;
      }
    }
  });

  it("drops a registry file whose live pid is not the process that wrote it, and keeps one that is", () => {
    const home = makeTempDir();
    mkdirSync(join(home, "sessions"), { recursive: true });
    const write = (pid: number, startedAt: number): void => {
      const entry = { pid, sessionId: `s-${pid}-${startedAt}`, cwd: "/work", status: "idle", kind: "interactive", entrypoint: "cli", startedAt, updatedAt: startedAt };
      writeFileSync(join(home, "sessions", `${pid}.json`), JSON.stringify(entry));
    };
    write(process.pid, ownStartMs - YEAR_MS);
    expect(readClaudeRegistry(home).processes).toHaveLength(1);
    const result = readClaudeRegistry(home, undefined, createClaudeProcessCheck());
    expect(result.processes).toEqual([]);
    expect(result.skipped.dead).toBe(1);
    write(process.pid, ownStartMs);
    expect(readClaudeRegistry(home, undefined, createClaudeProcessCheck()).processes).toHaveLength(1);
  });
});
