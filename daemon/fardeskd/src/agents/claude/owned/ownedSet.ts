import { FardeskError } from "../../../core/errors.js";
import type { RunningSession } from "./session.js";
import type { OwnedEntry, StateFile } from "./stateFile.js";

/** `home`: the Claude home folder the session runs in; resuming, stopping and restoring all use it. */
export type Owned = { session: RunningSession; cwd: string; model: string | null; home: string };

export type OwnedSet = {
  /** Registers a running session; `conflict` when another live session already holds the id (the caller closes its own). */
  add(sessionId: string, entry: Owned): void;
  /** Removes the entry only while `session` is still the one registered under the id: a duplicate that ends must not take the real one with it. */
  remove(sessionId: string, session: RunningSession): void;
  /** Moves an owned entry to the id its conversation continues under (after /clear). */
  rekey(previousId: string, newId: string): void;
  /** The id a session's conversation goes on under now: itself, or after one or more /clear the newest id (#246). */
  follow(sessionId: string): string;
  /** The model the session runs on from now on (kept in the state file, so a resume or a restart continues on it). */
  setModel(sessionId: string, model: string | null): void;
  has(sessionId: string): boolean;
  require(sessionId: string): Owned;
  entries(): [string, Owned][];
  /** From now on the state file stays as it is: a daemon restart restores what was owned. */
  freeze(): void;
  persist(): void;
  persisted(): OwnedEntry[];
  /** A restore starts: until each entry is settled, the state file keeps the ones that are not back yet. */
  beginRestore(entries: readonly OwnedEntry[]): void;
  /** One restored entry is done, resumed (it is owned now) or dropped (it must leave the file at the next write). */
  settleRestore(sessionId: string): void;
};

function requireEntry(owned: Map<string, Owned>, sessionId: string): Owned {
  const entry = owned.get(sessionId);
  if (entry === undefined) throw new FardeskError("not_found", `session ${sessionId} is not owned by fardeskd`);
  return entry;
}

function moveEntry(owned: Map<string, Owned>, previousId: string, newId: string): void {
  const entry = owned.get(previousId);
  if (entry === undefined) return;
  owned.set(newId, entry);
  owned.delete(previousId);
}

/** A new entry object under the same id: the session itself stays the registered one. */
function replaceModel(owned: Map<string, Owned>, sessionId: string, model: string | null): void {
  owned.set(sessionId, { ...requireEntry(owned, sessionId), model });
}

type Registry ={ owned: Map<string, Owned>; restoring: Map<string, OwnedEntry> };

// What is running now plus what a restore has not brought back yet: a write in between never loses the latter.
function entriesToWrite({ owned, restoring }: Registry): OwnedEntry[] {
  const running = [...owned].map(([sessionId, entry]): OwnedEntry => ({ sessionId, cwd: entry.cwd, model: entry.model }));
  const waiting = [...restoring.values()].filter((entry) => !owned.has(entry.sessionId));
  return [...running, ...waiting];
}

function refuseOtherLiveSession(owned: Map<string, Owned>, sessionId: string, entry: Owned): void {
  const existing = owned.get(sessionId);
  if (existing !== undefined && existing.session !== entry.session) {
    throw new FardeskError("conflict", `session ${sessionId} is already running under fardeskd`);
  }
}

const lookups = (owned: Map<string, Owned>): Pick<OwnedSet, "has" | "require" | "entries"> => ({
  has: (sessionId): boolean => owned.has(sessionId),
  require: (sessionId): Owned => requireEntry(owned, sessionId),
  entries: (): [string, Owned][] => [...owned],
});

const restoreBook = (restoring: Map<string, OwnedEntry>): Pick<OwnedSet, "beginRestore" | "settleRestore"> => ({
  beginRestore(entries): void {
    for (const entry of entries) restoring.set(entry.sessionId, entry);
  },
  settleRestore: (sessionId): void => { restoring.delete(sessionId); },
});

/** The newest id over every clear since `sessionId`; a loop (never expected) stops at the id seen twice. */
function followClears(continued: ReadonlyMap<string, string>, sessionId: string): string {
  const seen = new Set<string>();
  let at = sessionId;
  for (let next = continued.get(at); next !== undefined && !seen.has(next); next = continued.get(at)) {
    seen.add(at);
    at = next;
  }
  return at;
}

/** /clear: the entry moves to the new id, and the old id keeps leading there (one small entry per clear while the daemon runs). */
function clearBook(owned: Map<string, Owned>, persist: () => void): Pick<OwnedSet, "rekey" | "follow"> {
  const continued = new Map<string, string>();
  return {
    rekey(previousId, newId): void {
      moveEntry(owned, previousId, newId);
      if (previousId !== newId) continued.set(previousId, newId);
      persist();
    },
    follow: (sessionId): string => followClears(continued, sessionId),
  };
}

export function createOwnedSet(stateFile: StateFile): OwnedSet {
  const registry: Registry = { owned: new Map<string, Owned>(), restoring: new Map<string, OwnedEntry>() };
  const { owned } = registry;
  let frozen = false;
  const persist = (): void => {
    if (!frozen) stateFile.write(entriesToWrite(registry));
  };
  return {
    ...lookups(owned),
    ...restoreBook(registry.restoring),
    ...clearBook(owned, persist),
    add(sessionId, entry): void {
      refuseOtherLiveSession(owned, sessionId, entry);
      owned.set(sessionId, entry);
      persist();
    },
    remove(sessionId, session): void {
      if (owned.get(sessionId)?.session !== session) return;
      owned.delete(sessionId);
      persist();
    },
    setModel: (sessionId, model): void => { replaceModel(owned, sessionId, model); persist(); },
    freeze: (): void => { frozen = true; },
    persist,
    persisted: (): OwnedEntry[] => stateFile.read(),
  };
}
