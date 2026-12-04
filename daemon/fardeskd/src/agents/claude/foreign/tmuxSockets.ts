// Every tmux server of this user: the default one plus each socket in `<TMUX_TMPDIR or /tmp>/tmux-<uid>/` (tmux -L and -S servers).
import { readdirSync, statSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";

const DEFAULT_TMUX_DIR = "/tmp";

function isSocket(path: string): boolean {
  try {
    return statSync(path).isSocket();
  } catch {
    return false;
  }
}

function entriesOf(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** Absolute paths of the tmux sockets that exist. The uid and the environment are parameters so callers (and tests) stay explicit. */
export function listTmuxSockets(env: NodeJS.ProcessEnv, uid: number): string[] {
  const roots = new Set([env["TMUX_TMPDIR"] ?? DEFAULT_TMUX_DIR, DEFAULT_TMUX_DIR]);
  const sockets: string[] = [];
  for (const root of roots) {
    const dir = join(root, `tmux-${uid}`);
    for (const name of entriesOf(dir)) {
      const path = join(dir, name);
      if (isSocket(path)) sockets.push(path);
    }
  }
  return sockets;
}

const PROBE_TIMEOUT_MS = 300;
/**
 * At most this many sockets are probed at once. Every probe holds a file descriptor until it is answered, and the
 * folder holds a socket file for every tmux server that ever ran (tmux leaves it behind when the server ends). Probing
 * them all at once opened one descriptor per file: on 2026-12-02 a test machine had 5,300 such files, two scans that
 * overlapped held more than 10,240 descriptors, and while they did every process start of the daemon failed with
 * EBADF (macOS posix_spawn refuses a descriptor number of 10,240 or more, OPEN_MAX, and the new child's pipe got one).
 */
export const PROBE_CONCURRENCY = 16;

/** `work` applied to every item, results in the items' order, with at most `limit` calls running at a time. */
export async function mapBounded<T, R>(items: readonly T[], work: (item: T) => Promise<R>, limit = PROBE_CONCURRENCY): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await work(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return results;
}

/** The sockets of `paths` on which a server answers, in their order; at most `limit` probes (descriptors) at a time. */
export async function acceptingSockets(paths: readonly string[], accepts: (path: string) => Promise<boolean> = socketAccepts, limit = PROBE_CONCURRENCY): Promise<string[]> {
  const alive = await mapBounded(paths, accepts, limit);
  return paths.filter((_, index) => alive[index]);
}

/** True when a tmux server answers on the socket; stale socket files of dead servers are refused at once and cost no process. */
export async function socketAccepts(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(path);
    const finish = (accepted: boolean): void => {
      socket.destroy();
      resolve(accepted);
    };
    socket.setTimeout(PROBE_TIMEOUT_MS, () => { finish(false); });
    socket.once("connect", () => { finish(true); });
    socket.once("error", () => { finish(false); });
  });
}
