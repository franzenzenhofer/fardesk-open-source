// The socket files of private test tmux servers (fardesk-test-*) whose server is gone. tmux leaves the file behind when
// its server ends, and every daemon scan probes each file of the folder: 5,315 such files of old test runs made the
// scans of 2026-12-02 hold more than 10,240 descriptors, and every process start of the test daemons failed with EBADF.
// The tests end their own servers (test/support/terminals.ts); this sweep takes away what a killed worker left.
import { unlinkSync } from "node:fs";
import { connect } from "node:net";
import { basename } from "node:path";
import { mapLimited } from "../../src/core/limited.js";
import { listTmuxSockets, PROBE_CONCURRENCY } from "../../src/agents/claude/foreign/tmuxSockets.js";
import { SANDBOX_TMUX_PREFIX } from "../../src/core/sandbox.js";

const PROBE_TIMEOUT_MS = 1_000;

/** True only when the connection is refused: nothing listens on the file any more. A live or busy server keeps it. */
export async function serverGone(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(path);
    const finish = (gone: boolean): void => {
      socket.destroy();
      resolve(gone);
    };
    socket.setTimeout(PROBE_TIMEOUT_MS, () => { finish(false); });
    socket.once("connect", () => { finish(false); });
    socket.once("error", (error: NodeJS.ErrnoException) => { finish(error.code === "ECONNREFUSED"); });
  });
}

/** Removes the files among `paths` that belong to a test server (fardesk-test-*) that is gone; returns the removed ones. */
export async function removeDeadTestSockets(paths: readonly string[]): Promise<string[]> {
  const candidates = paths.filter((path) => basename(path).startsWith(SANDBOX_TMUX_PREFIX));
  const gone = await mapLimited(candidates, PROBE_CONCURRENCY, serverGone);
  const removed: string[] = [];
  candidates.forEach((path, index) => {
    if (gone[index] !== true) return;
    try {
      unlinkSync(path);
      removed.push(path);
    } catch {
      // removed already
    }
  });
  return removed;
}

/** Every test socket file of this user whose server is gone, in every folder the daemon scans. */
export async function sweepDeadTestSockets(): Promise<string[]> {
  return removeDeadTestSockets(listTmuxSockets(process.env, process.getuid?.() ?? 0));
}
