// Running or ended for the pi chats that Fardesk did not start (pi leaves no lock, pid or state file). The rule from the
// spike: a chat is live when a pi process runs in its working folder and the chat is among the newest files of that
// folder (as many as there are processes) and was written to recently or has a turn open. Everything else is ended.
import type { SessionStatus } from "../../contract/schema.js";
import type { FolderCounts } from "./liveness.js";

import type { OwnedState } from "../ownedView.js";

export type { OwnedState };

export type StatusEntry = { cwd: string; lastWriteMs: number; turnOpen: boolean; owned: OwnedState | null };

export type StatusInput<T extends StatusEntry> = { entries: readonly T[]; counts: FolderCounts; now: number; recentMs: number };

export type Statused<T> = { entry: T; status: SessionStatus };

function terminalStatuses<T extends StatusEntry>(input: StatusInput<T>): Statused<T>[] {
  const folders = new Map<string, T[]>();
  for (const entry of input.entries) if (entry.owned === null) folders.set(entry.cwd, [...(folders.get(entry.cwd) ?? []), entry]);
  return [...folders].flatMap(([cwd, entries]) => entries.toSorted((a, b) => b.lastWriteMs - a.lastWriteMs).map((entry, rank): Statused<T> => {
    const running = rank < (input.counts.get(cwd) ?? 0) && (entry.turnOpen || input.now - entry.lastWriteMs < input.recentMs);
    return { entry, status: !running ? "ended" : entry.turnOpen ? "working" : "idle" };
  }));
}

/** The status of every entry: what its owner says for a chat Fardesk runs, else what the processes and the file say. */
export function statusesOf<T extends StatusEntry>(input: StatusInput<T>): Statused<T>[] {
  const owned = input.entries.flatMap((entry): Statused<T>[] => (entry.owned === null ? [] : [{ entry, status: entry.owned }]));
  return [...terminalStatuses(input), ...owned];
}
