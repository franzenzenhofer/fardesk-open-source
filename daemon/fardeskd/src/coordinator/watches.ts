// "Tell me when it is done": the daemon watches the live lists, so the Coordinator never waits or polls, and wakes it with
// one note. The watches are part of the memory: a restart forgets none, and a stand-in knows them.
import { z } from "zod";
import type { SessionSummary } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import { MS_PER_MINUTE } from "../core/time.js";
import { needsOwner } from "../sessions/needsOwner.js";
import { titleOf } from "./fleet.js";
import type { Chat, FleetMachine } from "./fleet.js";

const MAX_WATCHES = 20;
/** Work handed over a moment ago may not have begun yet: until then an idle chat is not "done". */
const BEGINS_WITHIN_MS = 1.5 * MS_PER_MINUTE;

export const watchSchema = z.object({ machine: z.string().min(1), sessionId: z.string().min(1), title: z.string().min(1), at: z.number(), worked: z.boolean() });
export type Watch = z.infer<typeof watchSchema>;

export type Watches = {
  add(chat: Chat): void;
  /** One sentence for each watched chat that is done, waits for the owner or left the list; it is not watched any more. */
  due(fleet: readonly FleetMachine[]): string[];
};

const isWorking = ({ status, background }: SessionSummary): boolean => status === "working" || background > 0;

/** What became of the chat; null: nothing to tell yet. An offline computer says nothing about its chats. */
function outcome({ machine, sessionId, title, at, worked }: Watch, fleet: readonly FleetMachine[], nowMs: number): string | null {
  const home = fleet.find(({ name, online }) => online && name === machine);
  if (home === undefined) return null;
  const session = home.sessions.find(({ id }) => id === sessionId);
  const chat = `The chat "${title}" on ${home.displayName ?? machine}`;
  if (session === undefined) return `${chat} is not in the list any more.`;
  if (needsOwner(session)) return `${chat} waits for the owner.`;
  if (session.status === "ended") return `${chat} stopped.`;
  return isWorking(session) || (!worked && nowMs - at < BEGINS_WITHIN_MS) ? null : `${chat} is done.`;
}

/** `kept`: where the watches are written down (the memory). */
export function createWatches(kept: { watches(): readonly Watch[]; watch(next: Watch[]): void }, now: () => number): Watches {
  return {
    add({ machine, session }): void {
      const others = kept.watches().filter(({ sessionId }) => sessionId !== session.id);
      if (others.length >= MAX_WATCHES) throw new FardeskError("conflict", `already watching ${String(MAX_WATCHES)} chats`);
      kept.watch([...others, { machine, sessionId: session.id, title: titleOf(session), at: now(), worked: isWorking(session) }]);
    },
    due(fleet): string[] {
      const watches = kept.watches();
      if (watches.length === 0) return [];
      const seen = watches.map((watch) => ({ watch, told: outcome(watch, fleet, now()) }));
      const works = (watch: Watch): boolean => fleet.some(({ name, sessions }) => name === watch.machine && sessions.some((session) => session.id === watch.sessionId && isWorking(session)));
      const left = seen.filter(({ told }) => told === null).map(({ watch }) => (watch.worked || !works(watch) ? watch : { ...watch, worked: true }));
      if (left.length < watches.length || left.some((watch, index) => watch !== watches[index])) kept.watch(left);
      return seen.flatMap(({ told }) => told ?? []);
    },
  };
}
