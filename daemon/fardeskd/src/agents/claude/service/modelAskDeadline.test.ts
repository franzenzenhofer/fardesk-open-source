// #317: a model call whose program never answers ends by its deadline, ends the program with every process it started,
// and leaves no working folder behind. The program is a real executable that only sleeps.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { makeTempDir, waitUntil } from "../../../../test/support/env.js";
import { createLogger } from "../../../core/log.js";
import { createModelAsk } from "./modelAsk.js";

const DEADLINE_MS = 1_500;

function sleeping(marker: string): boolean {
  try {
    return execFileSync("pgrep", ["-f", marker], { encoding: "utf8" }).trim() !== "";
  } catch {
    return false;
  }
}

it("ends a call the program never answers by the deadline, with its processes, and removes its working folder", async () => {
  const dir = makeTempDir("fd-ask-");
  const seconds = String(2_000_000 + Math.floor(Math.random() * 1_000_000));
  const marker = `sleep ${seconds}`;
  const program = join(dir, "claude");
  writeFileSync(program, `#!/bin/sh\npwd > '${join(dir, "cwd.txt")}'\n${marker}; true\n`);
  chmodSync(program, 0o755);
  const ask = createModelAsk({ claudeBinary: program, claudeHome: makeTempDir(), model: "haiku", log: createLogger(() => undefined, () => new Date()), deadlineMs: DEADLINE_MS });
  const started = Date.now();
  await expect(ask("system", "prompt")).rejects.toThrow("did not answer within");
  expect(Date.now() - started).toBeLessThan(DEADLINE_MS * 4);
  expect(sleeping(marker)).toBe(false);
  await waitUntil(() => existsSync(join(dir, "cwd.txt")));
  expect(existsSync(readFileSync(join(dir, "cwd.txt"), "utf8").trim())).toBe(false);
});
