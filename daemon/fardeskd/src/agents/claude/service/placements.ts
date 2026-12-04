// Where the typable watch last found each live session's terminal, so a send types at once instead of scanning the
// process table again. An entry is only trusted for a short time; a miss or a failed typing falls back to `locate`.
import type { Placement } from "./terminal.js";

/** Three default typable polls (5 s): a terminal that moved or closed is found again by `locate` after at most this long. */
export const PLACEMENT_TTL_MS = 15_000;

/** The placements a send may type at: panes and Ghostty terminals only, the others have nothing to type into. */
export type TypablePlacement = Extract<Placement, { kind: "pane" | "ghostty" }>;

export type PlacementCache = {
  /** The remembered placement of `pid`, or null when none is known or it is older than the lifetime. */
  recall(pid: number): TypablePlacement | null;
  /** Replaces everything: pids that are not in `found` are forgotten. */
  replaceAll(found: ReadonlyMap<number, TypablePlacement>): void;
  forget(pid: number): void;
};

export function createPlacementCache(now: () => number): PlacementCache {
  let entries = new Map<number, { placement: TypablePlacement; at: number }>();
  return {
    recall(pid): TypablePlacement | null {
      const entry = entries.get(pid);
      return entry === undefined || now() - entry.at >= PLACEMENT_TTL_MS ? null : entry.placement;
    },
    replaceAll(found): void {
      const at = now();
      entries = new Map([...found].map(([pid, placement]) => [pid, { placement, at }]));
    },
    forget(pid): void {
      entries.delete(pid);
    },
  };
}
