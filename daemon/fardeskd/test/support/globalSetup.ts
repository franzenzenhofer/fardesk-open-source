// Before and after every run: the socket files of test tmux servers that are gone are taken away (see staleTestSockets.ts).
// Before every run: what runs left that were killed is ended and deleted (see deadRuns.ts).
// Every run gets a temp folder of its own (#439): TMPDIR points at it for the run, so every helper that calls tmpdir()
// (makeTempDir and the homes in test/support) makes its folders there, and teardown deletes the folder with all of them.
// Before, those folders stayed in the real temp folder until macOS deleted them at the next boot (95,453 entries in
// 20,823 folders on an owner machine). The folder is also the test sandbox (FARDESK_TEST_SANDBOX, src/core/sandbox.ts):
// every delivery of a test must target something inside it. Workers inherit both variables from this process.
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { SANDBOX_ENV } from "../../src/core/sandbox.js";
import { endDeadRuns, markRun } from "./deadRuns.js";
import { removeProjectFoldersOfRun, RUN_FOLDER_PREFIX } from "./projectFolders.js";
import { sweepDeadTestSockets } from "./staleTestSockets.js";

// Short on purpose: macOS limits a socket path to 104 bytes, and tests put tmux and inbox sockets a few folders deep
// inside the run folder. Under the per-user temp folder (56 characters) two socket tests went over the limit and hung.
const SHORT_TEMP_ROOT = "/tmp";

let runFolder: string | undefined;

export async function setup(): Promise<void> {
  endDeadRuns(SHORT_TEMP_ROOT);
  await sweepDeadTestSockets();
  runFolder = realpathSync(mkdtempSync(join(SHORT_TEMP_ROOT, RUN_FOLDER_PREFIX)));
  markRun(runFolder);
  process.env["TMPDIR"] = runFolder;
  process.env[SANDBOX_ENV] = runFolder;
}

export async function teardown(): Promise<void> {
  await sweepDeadTestSockets();
  if (runFolder === undefined) return;
  removeProjectFoldersOfRun();
  rmSync(runFolder, { recursive: true, force: true, maxRetries: 3 });
}
