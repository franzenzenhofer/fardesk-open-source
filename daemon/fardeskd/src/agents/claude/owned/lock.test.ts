// #445: the chat list and the takeover lock decide "is this chat running in a terminal" with the same rule. Real child
// processes and real registry files in a temp home; nothing is faked.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempDir, waitUntil } from "../../../../test/support/env.js";
import { registryFileOf, sessionsDirOf } from "../homes/layout.js";
import { collectProcesses } from "../sessions/storeSources.js";
import { createClaudeProcessCheck } from "../sessions/processFit.js";
import { liveHolders } from "./lock.js";

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const SESSION_ID = "11111111-2222-3333-4444-555555555555";
const children: ChildProcess[] = [];

afterEach(() => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
});

async function spawnIdleProcess(): Promise<number> {
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
  children.push(child);
  await waitUntil(() => child.pid !== undefined);
  return child.pid as number;
}

function writeRecord(home: string, pid: number, times: { startedAt: number; updatedAt: number }): void {
  mkdirSync(sessionsDirOf(home), { recursive: true });
  const record = { pid, sessionId: SESSION_ID, cwd: "/work", status: "idle", kind: "interactive", entrypoint: "cli", ...times };
  writeFileSync(registryFileOf(home, pid), JSON.stringify(record));
}

const listed = (home: string): string[] => [...collectProcesses([home], createClaudeProcessCheck()).byId.keys()];
const held = (home: string): number => liveHolders(home, SESSION_ID).length;

describe("a chat that runs in a terminal (#445)", () => {
  it("is live, in the list and in the lock, when its record has no process start and the session started long after the process", async () => {
    const home = makeTempDir();
    const pid = await spawnIdleProcess();
    const later = Date.now() + 10 * MINUTE_MS;
    writeRecord(home, pid, { startedAt: later, updatedAt: later });
    expect(listed(home)).toEqual([SESSION_ID]);
    expect(held(home)).toBe(1);
  });

  it("is live when only the last status change is recent: the record was written while the process ran", async () => {
    const home = makeTempDir();
    const pid = await spawnIdleProcess();
    writeRecord(home, pid, { startedAt: Date.now() - 2 * HOUR_MS, updatedAt: Date.now() });
    expect(listed(home)).toEqual([SESSION_ID]);
    expect(held(home)).toBe(1);
  });

  it("is not live when the pid went to a process that started after the record was written, in the list and in the lock", async () => {
    const home = makeTempDir();
    const pid = await spawnIdleProcess();
    const before = Date.now() - HOUR_MS;
    writeRecord(home, pid, { startedAt: before, updatedAt: before });
    expect(listed(home)).toEqual([]);
    expect(held(home)).toBe(0);
  });
});
