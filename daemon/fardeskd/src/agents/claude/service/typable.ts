// Which live sessions have a terminal Fardesk can type into (tmux pane or matched Ghostty terminal). Kept as a set the
// session store reads, so such sessions show replyMode "composer" even without an inbox socket.
import { FardeskError } from "../../../core/errors.js";
import { countShellChildren, readProcessTable } from "../../../core/processTree.js";
import type { ProcessTable } from "../../../core/processTree.js";
import { listAllPanes, paneOf } from "../foreign/tmux.js";
import type { PaneRef } from "../foreign/tmux.js";
import type { AgentSessions } from "../../types.js";
import { coalesced } from "./coalesce.js";
import type { PlacementCache, TypablePlacement } from "./placements.js";
import type { StartingChats } from "./startingChats.js";
import { ghosttyPlacement } from "./terminal.js";
import type { TerminalDeps } from "./terminal.js";

export const DENIED_RETRY_MS = 60_000;

export type TypableWatch = { refresh(): Promise<void>; close(): void };

/** Lets the hook handler (built early, in the core) ask for a refresh once the watch exists (built later, with the terminals). */
export type TypableTrigger = { refresh(): Promise<void>; attach(watch: TypableWatch): void };

export function createTypableTrigger(): TypableTrigger {
  let attached: TypableWatch | null = null;
  return {
    refresh: async (): Promise<void> => {
      if (attached === null) throw new FardeskError("internal", "no typable watch attached yet");
      await attached.refresh();
    },
    attach(watch): void {
      attached = watch;
    },
  };
}

export type TypableOptions = {
  deps: TerminalDeps;
  store: AgentSessions;
  typable: Set<number>;
  /** Filled with the terminal found for each typable pid, for the sends that follow. */
  placements: PlacementCache;
  /** Filled with the number of shell children (background Bash, Monitor) of every live Claude process, from the same process table read. */
  shellChildren: Map<number, number>;
  /** The chats that wait before they registered: looked for with the same process table. */
  starting: Pick<StartingChats, "look">;
  intervalMs: number;
  now: () => number;
};

async function placementOf(deps: TerminalDeps, scan: { table: ProcessTable; panes: PaneRef[] }, pid: number): Promise<TypablePlacement | null> {
  const pane = paneOf(scan.panes, scan.table, pid);
  if (pane !== null) return { kind: "pane", pane: pane.pane, socket: pane.socket };
  const ghostty = await ghosttyPlacement(deps, scan.table, pid, null);
  return ghostty?.kind === "ghostty" ? ghostty : null;
}

/** The terminal of every pid that has one a send can type into. */
async function typablePlacements(deps: TerminalDeps, table: ProcessTable, pids: number[]): Promise<Map<number, TypablePlacement>> {
  const result = new Map<number, TypablePlacement>();
  if (pids.length === 0) return result;
  const scan = { table, panes: await listAllPanes(deps) };
  for (const pid of pids) {
    const placement = await placementOf(deps, scan, pid);
    if (placement !== null) result.set(pid, placement);
  }
  return result;
}

type Live = ReturnType<AgentSessions["list"]>;

/** Swaps in what was found; a session whose typability or shell count changed is recomputed so its facts follow at once. */
function publish(options: TypableOptions, live: Live, found: ReadonlyMap<number, TypablePlacement>, counts: ReadonlyMap<number, number>): void {
  const { store, typable, shellChildren } = options;
  const changed = live.filter((session) => {
    const pid = session.pid ?? 0;
    return typable.has(pid) !== found.has(pid) || shellChildren.get(pid) !== counts.get(pid);
  });
  typable.clear();
  for (const pid of found.keys()) typable.add(pid);
  shellChildren.clear();
  for (const [pid, count] of counts) shellChildren.set(pid, count);
  options.placements.replaceAll(found);
  for (const session of changed) store.recompute(session.id);
}

/** After a denial the consent is asked again, at most once per DENIED_RETRY_MS. */
function createDeniedRetry(options: TypableOptions): () => Promise<void> {
  let deniedAt: number | null = null;
  return async (): Promise<void> => {
    if (options.deps.ghostty.status() !== "denied") {
      deniedAt = null;
      return;
    }
    deniedAt ??= options.now();
    if (options.now() - deniedAt < DENIED_RETRY_MS) return;
    deniedAt = options.now();
    await options.deps.ghostty.probe();
  };
}

export function createTypableWatch(options: TypableOptions): TypableWatch {
  const { deps, store } = options;
  const retryDenied = createDeniedRetry(options);

  const refreshNow = async (): Promise<void> => {
    const alive = store.list().filter((session) => session.status !== "ended" && session.pid !== null);
    await retryDenied();
    const table = await readProcessTable(deps.run);
    const unowned = alive.filter((session) => !session.owned);
    const found = await typablePlacements(deps, table, unowned.map((session) => session.pid ?? 0));
    const counts = new Map(alive.map((session) => [session.pid ?? 0, countShellChildren(table, session.pid ?? 0)]));
    publish(options, alive, found, counts);
    await options.starting.look(table);
  };

  // The timer, the hook handler and the actions all ask for a refresh: overlapping ones would each read the process table.
  const refresh = coalesced(refreshNow);
  const timer = setInterval(() => {
    refresh().catch((error: unknown) => {
      deps.log.warn("typable_refresh_failed", { error: (error as Error).message });
    });
  }, options.intervalMs);
  timer.unref();
  return { refresh, close: (): void => { clearInterval(timer); } };
}
