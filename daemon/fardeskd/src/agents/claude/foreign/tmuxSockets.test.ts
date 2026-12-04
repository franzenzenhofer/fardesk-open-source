// The scan for tmux servers holds few descriptors at a time, however many socket files the tmux folder has. tmux leaves
// a socket file behind for every server that ended; probing all of them at once held one descriptor each, and above
// 10,240 open descriptors macOS refuses every process start of the daemon with EBADF (2026-12-02).
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../../../test/support/env.js";
import { removeDeadTestSockets } from "../../../../test/support/staleTestSockets.js";
import { writeWrapper } from "../../../../test/support/terminals.js";
import { listAllPanes } from "./tmux.js";
import { acceptingSockets, listTmuxSockets, PROBE_CONCURRENCY } from "./tmuxSockets.js";

const STALE_FILES = 300;

/** `count` socket files whose server is gone, as tmux leaves them: a process listens on each, then is killed. */
async function staleSockets(dir: string, count: number, prefix = "fardesk-test-stale-"): Promise<void> {
  mkdirSync(dir, { recursive: true });
  const script = `const net = require("node:net"); const dir = process.argv[1]; let left = ${count};
for (let i = 0; i < ${count}; i++) net.createServer().listen(dir + "/" + ${JSON.stringify(prefix)} + i, () => { if (--left === 0) console.log("ready"); });`;
  const child = spawn(process.execPath, ["-e", script, dir], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((resolve) => { child.stdout.on("data", () => { resolve(); }); });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGKILL");
  await exited;
}

const openDescriptors = (): number => readdirSync("/dev/fd").length;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the scan for tmux servers", () => {
  it("holds a bounded number of descriptors while it probes hundreds of stale socket files", async () => {
    const root = makeTempDir("fdk-");
    await staleSockets(join(root, `tmux-${process.getuid?.() ?? 0}`), STALE_FILES);
    vi.stubEnv("TMUX_TMPDIR", root);
    const before = openDescriptors();
    const scan = listAllPanes({ tmuxBinary: writeWrapper().binary, run: () => Promise.resolve("") });
    const during = openDescriptors();
    expect(await scan).toEqual([]);
    expect(during - before).toBeLessThanOrEqual(2 * PROBE_CONCURRENCY);
  });

  it("probes at most the limit at once and keeps the order of the sockets that answer", async () => {
    let inFlight = 0;
    let most = 0;
    const accepts = async (path: string): Promise<boolean> => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight -= 1;
      return path.endsWith("0");
    };
    const paths = Array.from({ length: 100 }, (_, index) => `/tmp/tmux-0/s${index}`);
    expect(await acceptingSockets(paths, accepts, 7)).toEqual(paths.filter((path) => path.endsWith("0")));
    expect(most).toBe(7);
    expect(await acceptingSockets([], accepts, 7)).toEqual([]);
  });

  it("the test sweep removes the files of gone test servers and keeps live servers and other names", async () => {
    const root = makeTempDir("fdk-");
    const uid = process.getuid?.() ?? 0;
    const dir = join(root, `tmux-${uid}`);
    await staleSockets(dir, 3);
    await staleSockets(dir, 1, "someone-else-");
    const live = createServer();
    await new Promise<void>((resolve) => { live.listen(join(dir, "fardesk-test-live"), resolve); });
    const inDir = (): string[] => listTmuxSockets({ TMUX_TMPDIR: root }, uid).filter((path) => path.startsWith(dir));
    const removed = await removeDeadTestSockets(inDir());
    expect(removed.map((path) => path.slice(dir.length + 1)).sort()).toEqual(["fardesk-test-stale-0", "fardesk-test-stale-1", "fardesk-test-stale-2"]);
    expect(inDir().map((path) => path.slice(dir.length + 1))).toEqual(["fardesk-test-live", "someone-else-0"]);
    await new Promise<void>((resolve) => { live.close(() => { resolve(); }); });
  });
});
