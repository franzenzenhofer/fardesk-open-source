// A `codex` executable that runs the fake codex (fakeCodex.mjs) under node, and the log of what it was asked to do.
import { existsSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { makeTempDir } from "./env.js";

/** Never touched here: macOS refuses to start (SIGKILL) a program whose file changes while other tests start it; git keeps it executable. */
const FAKE_CODEX = new URL("./fakeCodex.mjs", import.meta.url).pathname;

export type CodexRun = { args: string[]; cwd: string; stdin: string; codexHome: string | undefined };

export type FakeCodex = {
  /** The path of the `codex` executable. */
  binary: string;
  logPath: string;
  /** Every turn the fake was asked to run, in order (a `--version` question is not one). */
  runs(): CodexRun[];
};

export function createFakeCodex(): FakeCodex {
  const dir = makeTempDir("fd-fakecodex-");
  const binary = join(dir, "codex");
  symlinkSync(FAKE_CODEX, binary);
  const logPath = join(dir, "codex.log");
  const runs = (): CodexRun[] => (existsSync(logPath) ? readFileSync(logPath, "utf8").trim().split("\n").map((line) => JSON.parse(line) as CodexRun) : []);
  return { binary, logPath, runs };
}
