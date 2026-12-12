// Which working folders have a pi process. pi leaves no lock, pid or state file (SPIKES, pi sessions): the only signs of a
// running terminal chat are a process named `pi` and the folder it was started in. The process table is the core-wide
// shared read (one `ps` for everybody at a time); the folder of each pi process is asked once per process (again at the
// next look when the question failed).
import type { RunCommand } from "../../config/bind.js";
import type { Logger } from "../../core/log.js";
import { commandName, readProcessTable } from "../../core/processTree.js";

/** How many pi processes run in each working folder. */
export type FolderCounts = ReadonlyMap<string, number>;

export type Liveness = {
  counts(): FolderCounts;
  /** Starts a look at the processes when the last one is older than the poll interval; a change is reported through `onChange`. */
  poll(): void;
  /** Resolves when no look is running (tests). */
  idle(): Promise<void>;
};

export type LivenessDeps = {
  run: RunCommand;
  log: Logger;
  now(): number;
  /** The processes that Fardesk started itself: their folders are known exactly and must not count as terminal chats. */
  ownedPids(): ReadonlySet<number>;
  onChange(): void;
  pollMs: number;
};

const PROCESS_NAME = "pi";

/** The working folder of one process (`lsof -Fn`: a `p<pid>` line, then `n<path>` lines). */
export function folderFromLsof(output: string): string | null {
  return output.split("\n").find((line) => line.startsWith("n/"))?.slice(1) ?? null;
}

/** The folder of one process; undefined when lsof failed (a timeout under load), so that the next look asks again. */
async function folderOf(deps: LivenessDeps, pid: number): Promise<string | null | undefined> {
  try {
    return folderFromLsof(await deps.run("lsof", ["-a", "-d", "cwd", "-Fn", "-p", String(pid)]));
  } catch (error) {
    deps.log.warn("pi_folder_unknown", { pid, error: error instanceof Error ? error.message : String(error) });
    return undefined;
  }
}

/** Asks the folder of every process not known yet; a failed question is not kept, so the next look asks again. */
async function learnFolders(deps: LivenessDeps, folders: Map<number, string | null>, pids: readonly number[]): Promise<void> {
  for (const pid of pids) {
    if (folders.has(pid)) continue;
    const folder = await folderOf(deps, pid);
    if (folder !== undefined) folders.set(pid, folder);
  }
}

const sameCounts = (a: FolderCounts, b: FolderCounts): boolean => a.size === b.size && [...a].every(([folder, count]) => b.get(folder) === count);

export function createLiveness(deps: LivenessDeps): Liveness {
  let counts: FolderCounts = new Map();
  const folders = new Map<number, string | null>();
  let lastAt: number | null = null;
  let running: Promise<void> | null = null;

  async function look(): Promise<void> {
    const owned = deps.ownedPids();
    const table = await readProcessTable(deps.run);
    const pids = [...table.values()].filter((info) => commandName(info) === PROCESS_NAME && !owned.has(info.pid)).map((info) => info.pid);
    for (const pid of folders.keys()) if (!pids.includes(pid)) folders.delete(pid);
    await learnFolders(deps, folders, pids);
    const next = new Map<string, number>();
    for (const folder of folders.values()) if (folder !== null) next.set(folder, (next.get(folder) ?? 0) + 1);
    const changed = !sameCounts(counts, next);
    counts = next;
    if (changed) deps.onChange();
  }

  return {
    counts: () => counts,
    poll(): void {
      const now = deps.now();
      if (running !== null || (lastAt !== null && now - lastAt < deps.pollMs)) return;
      lastAt = now;
      running = look()
        .catch((error: unknown) => { deps.log.warn("pi_processes_unreadable", { error: error instanceof Error ? error.message : String(error) }); })
        .finally(() => { running = null; });
    },
    idle: async () => running ?? undefined,
  };
}
