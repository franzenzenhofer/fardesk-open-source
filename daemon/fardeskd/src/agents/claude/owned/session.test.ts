// An owned session against the fake Claude CLI (fakeDialogClaude.mjs): a message during the close, two clears or compacts
// at once, and a start that never gets its handshake answered (#314).
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempDir, waitUntil } from "../../../../test/support/env.js";
import { neverStartingDeps } from "../../../../test/support/ownedDeps.js";
import { liveHolders } from "./lock.js";
import { createOwnedRunner } from "./runner.js";
import type { OwnedRunner } from "./types.js";

const FAKE_CLAUDE = fileURLToPath(new URL("../../../../test/support/fakeDialogClaude.mjs", import.meta.url));
const FAKE_ENV = ["FAKE_DIALOG_LOG", "FAKE_SESSION_ID", "FAKE_SILENT"] as const;
const START_TIMEOUT_MS = 500;
const runners: OwnedRunner[] = [];

afterEach(async () => {
  for (const runner of runners.splice(0)) await runner.close();
  for (const name of FAKE_ENV) Reflect.deleteProperty(process.env, name);
});

type Rig = { dir: string; id: string; runner: OwnedRunner; written: () => string[] };

function rig(): Rig {
  const dir = makeTempDir("fd-owned-session-");
  const id = randomUUID();
  const log = join(dir, "stdin.log");
  process.env.FAKE_DIALOG_LOG = log;
  process.env.FAKE_SESSION_ID = id;
  const runner = createOwnedRunner(neverStartingDeps(dir, { claudeBinary: FAKE_CLAUDE, startTimeoutMs: START_TIMEOUT_MS }));
  runners.push(runner);
  const written = (): string[] => readFileSync(log, "utf8").split("\n").filter((line) => line.length > 0);
  return { dir, id, runner, written };
}

const userLines = (lines: string[], text: string): string[] => lines.filter((line) => line.includes(`"content":"${text}"`));

function thrownBy(work: () => void): unknown {
  try {
    work();
    return null;
  } catch (error) {
    return error;
  }
}

describe("an owned session that is ending", () => {
  it("refuses a message sent after the close began instead of dropping it", async () => {
    const { id, runner } = rig();
    await runner.resume(id);
    const stopping = runner.stop(id);
    expect(thrownBy(() => { runner.send(id, "wait, one more thing"); })).toMatchObject({ code: "conflict" });
    await stopping;
  }, 20_000);
});

describe("two clears or compacts at once", () => {
  it("types /clear once and settles both calls with the new id", async () => {
    const { id, runner, written } = rig();
    await runner.resume(id);
    const [first, second] = await Promise.all([runner.clear(id), runner.clear(id)]);
    expect([first, second]).toEqual([`${id}-cleared-1`, `${id}-cleared-1`]);
    expect(userLines(written(), "/clear")).toHaveLength(1);
  }, 20_000);

  it("types /compact once and settles both calls", async () => {
    const { id, runner, written } = rig();
    await runner.resume(id);
    await Promise.all([runner.compact(id), runner.compact(id)]);
    expect(userLines(written(), "/compact")).toHaveLength(1);
  }, 20_000);
});

describe("a new chat whose claude never answers its start", () => {
  it("fails by the deadline and ends the process", async () => {
    const { dir, id, runner } = rig();
    process.env.FAKE_SILENT = "1";
    const started = Date.now();
    await expect(runner.start({ cwd: dir, sessionId: id, worktree: false, model: null })).rejects.toMatchObject({ code: "internal" });
    expect(Date.now() - started).toBeLessThan(START_TIMEOUT_MS + 5_000);
    expect(runner.isOwned(id)).toBe(false);
    await waitUntil(() => liveHolders(dir, id).length === 0, 10_000);
  }, 20_000);
});
