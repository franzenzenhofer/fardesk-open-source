// A test run that was killed cannot clean up; the next one does it (test/support/deadRuns.ts). Real processes, a real tmux server.
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { endDeadRuns, markRun } from "../../test/support/deadRuns.js";
import { makeTempDir, waitUntil } from "../../test/support/env.js";
import { encodeCwd } from "../../test/support/projectFolders.js";
import { isProcessAlive } from "./processes.js";

const SLEEP = "sleep 300; true";

/** The number of a process that has ended. */
function endedPid(): number {
  return Number(execFileSync("/bin/sh", ["-c", "echo $$"], { encoding: "utf8" }));
}

function runFolder(root: string, name: string): string {
  const folder = join(root, name);
  mkdirSync(folder);
  return folder;
}

/** A process that outlives its parent, like the one a killed run leaves; its command names the folder. */
async function orphanOf(folder: string): Promise<number> {
  const file = join(folder, "orphan.pid");
  spawn("/bin/sh", ["-c", `/bin/sh -c 'echo $$ > ${file}; ${SLEEP}' &`], { stdio: "ignore" });
  await waitUntil(() => existsSync(file) && execFileSync("cat", [file], { encoding: "utf8" }).trim() !== "");
  const pid = Number(execFileSync("cat", [file], { encoding: "utf8" }));
  await waitUntil(() => execFileSync("ps", ["-o", "ppid=", "-p", String(pid)], { encoding: "utf8" }).trim() === "1");
  return pid;
}

/** The process in a pane of a tmux server whose socket lies in a tmux folder of the run. */
function paneOf(folder: string): number {
  const sockets = join(folder, "tm-abc123");
  mkdirSync(sockets);
  const args = ["-L", "fardesk-test-left", "new-session", "-d", "-P", "-F", "#{pane_pid}", SLEEP];
  return Number(execFileSync("tmux", args, { encoding: "utf8", env: { ...process.env, TMUX_TMPDIR: sockets } }));
}

describe("endDeadRuns", () => {
  it("ends the terminals and processes of a killed run and deletes its folder, and leaves a run that is going on alone", async () => {
    const root = realpathSync(makeTempDir("fd-runs-"));
    const [dead, going] = [runFolder(root, "fdv-dead01"), runFolder(root, "fdv-going1")];
    markRun(dead, endedPid());
    markRun(going);
    const [pane, orphan, kept] = [paneOf(dead), await orphanOf(dead), await orphanOf(going)];
    expect(endDeadRuns(root, makeTempDir("fd-claude-home-"))).toEqual([dead]);
    await waitUntil(() => !isProcessAlive(pane) && !isProcessAlive(orphan));
    expect(existsSync(dead)).toBe(false);
    expect(existsSync(going)).toBe(true);
    expect(isProcessAlive(kept)).toBe(true);
    process.kill(kept, "SIGKILL");
  });

  it("ends what is left of a run whose folder is gone already, and its chats in the Claude home", async () => {
    const root = realpathSync(makeTempDir("fd-runs-"));
    const home = makeTempDir("fd-claude-home-");
    const [gone, going] = [runFolder(root, "fdv-gone01"), runFolder(root, "fdv-going2")];
    markRun(going);
    const chatOf = (folder: string): string => join(home, "projects", encodeCwd(join(folder, "fd-owned-abc123")));
    for (const folder of [gone, going, join(root, "fdv-chats1")]) mkdirSync(chatOf(folder), { recursive: true });
    const orphan = await orphanOf(gone);
    rmSync(gone, { recursive: true });
    expect(endDeadRuns(root, home)).toEqual([join(root, "fdv-chats1"), gone]);
    await waitUntil(() => !isProcessAlive(orphan));
    expect([gone, going, join(root, "fdv-chats1")].map((folder) => existsSync(chatOf(folder)))).toEqual([false, true, false]);
  });

  it("deletes a folder in which a test took the permissions away", () => {
    const root = realpathSync(makeTempDir("fd-runs-"));
    const dead = runFolder(root, "fdv-locked");
    markRun(dead, endedPid());
    const locked = runFolder(dead, "locked");
    writeFileSync(join(locked, "file"), "x");
    chmodSync(locked, 0o000);
    expect(endDeadRuns(root, makeTempDir("fd-claude-home-"))).toEqual([dead]);
    expect(existsSync(dead)).toBe(false);
  });

  it("takes a folder without a process number, of an earlier version, only once it is an hour old, and nothing else", () => {
    const root = realpathSync(makeTempDir("fd-runs-"));
    const [old] = [runFolder(root, "fdv-old001"), runFolder(root, "fdv-young1"), runFolder(root, "fdv-not-a-run"), runFolder(root, "mine")];
    writeFileSync(join(root, "fdv-afile1"), "");
    const twoHoursAgo = new Date(Date.now() - 7_200_000);
    for (const name of ["fdv-old001", "fdv-not-a-run", "mine"]) utimesSync(join(root, name), twoHoursAgo, twoHoursAgo);
    expect(endDeadRuns(root, makeTempDir("fd-claude-home-"))).toEqual([old]);
    for (const name of ["fdv-young1", "fdv-not-a-run", "mine", "fdv-afile1"]) expect(existsSync(join(root, name))).toBe(true);
  });
});
