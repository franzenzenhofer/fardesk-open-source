// The list of sessions the phone sees, built once per short window instead of once per call.
// Building it sorts every session and checks the disk for each ended one, and one `GET /v1/machine`
// or one stream hello asks for it twice, every few seconds from every hub that probes this machine.
import { join } from "node:path";
import { CONFIG_DEFAULTS } from "../config/config.js";
import type { Config } from "../config/config.js";
import { COORDINATOR_DIR } from "../coordinator/session.js";
import type { SessionSummary } from "../contract/schema.js";
import { visibleSessions } from "../sessions/visible.js";
import type { Closer, Core } from "./core.js";

/** Longest age of a built list. Anything that changes the list on purpose drops it at once; this bounds the rest (a session that ends, time passing). */
export const VISIBLE_MEMO_MS = 1000;
const HOURS_PER_DAY = 24;

export type VisibleList = {
  get(): SessionSummary[];
  /** Drops the built list: the next `get` builds a fresh one. */
  invalidate(): void;
};

/**
 * The hidden mark ends when the session runs again, so it is not hidden again the next time it stops. Only a session the
 * store knows and that is not ended counts: an id the store does not hold (not read yet after a restart, or fallen out of
 * the newest ended ones) keeps its mark.
 */
export function forgetRevived({ store, hiddenStore }: Pick<Core, "store" | "hiddenStore">): void {
  for (const id of hiddenStore.ids()) {
    const known = store.find(id);
    if (known !== undefined && known.summary.status !== "ended") hiddenStore.set(id, false);
  }
}

export const hiddenRootsOf = (config: Config): string[] => [join(config.stateDir, COORDINATOR_DIR)];

function build(config: Config, core: Core): SessionSummary[] {
  const { store, hiddenStore } = core;
  const { tidyList, listEnded, listQuietAfterHours } = config.sessions;
  const endedWithinHours = endedWindowHours(config);
  forgetRevived(core);
  const hiddenIds = hiddenStore.ids();
  if (tidyList) return visibleSessions(store.list(), { now: Date.now(), endedWithinHours, quietAfterHours: listQuietAfterHours, maxEnded: listEnded, hiddenRoots: hiddenRootsOf(config), hiddenIds });
  return store.list().filter((session) => !hiddenIds.has(session.id));
}

/** The window for stopped chats in the main list: the hours setting, else an older config's days. */
export function endedWindowHours(config: Config): number {
  const { listEndedWithinHours, listEndedWithinDays } = config.sessions;
  return listEndedWithinDays !== undefined && listEndedWithinHours === CONFIG_DEFAULTS.sessions.listEndedWithinHours ? listEndedWithinDays * HOURS_PER_DAY : listEndedWithinHours;
}

export function createVisibleList(config: Config, core: Core, closers: Closer[]): VisibleList {
  let built: { at: number; list: SessionSummary[] } | null = null;
  const invalidate = (): void => {
    built = null;
  };
  // Every published session change (a label, a pin, a mute, a status) may change the list.
  closers.push(core.bus.subscribe((event) => {
    if (event.type === "session") invalidate();
  }));
  // A session that vanished publishes nothing, so an asked-for refresh (a hook event, an action) drops the list too.
  const refresh = core.store.refresh.bind(core.store);
  core.store.refresh = (): void => {
    refresh();
    invalidate();
  };
  return {
    get(): SessionSummary[] {
      const now = Date.now();
      if (built === null || now - built.at >= VISIBLE_MEMO_MS) built = { at: now, list: build(config, core) };
      return [...built.list];
    },
    invalidate,
  };
}
