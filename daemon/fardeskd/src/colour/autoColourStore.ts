// The automatic colour of every session, assigned once in creation order and kept in a strict JSON state file, so
// it stays the same across restarts and on every device. Same helper as the label and mute stores.
// Chats of one family (#242) share a base colour (kept by the family store in families.json) and each takes a preset
// of nearly the same hue (autoColour.ts). A family's base is the colour its oldest chat already had, so a family
// keeps the look it had; a chat whose kept colour is not of its family's hue gets one that is.
import { z } from "zod";
import { readJsonState, writeJsonState } from "../core/jsonState.js";
import { labelColorSchema } from "../contract/schema.js";
import { familyColours, pickAutoColour, pickFamilyColour } from "./autoColour.js";

const fileSchema = z.strictObject({ colors: z.record(z.string().min(1), labelColorSchema) });

/** `family`: the chat's family key (sessions/familyStore.ts); absent or null: it has none. */
export type AutoColourInput = { id: string; startedAtMs: number; userColor: string | null; family?: string | null };

/** Where the base colour of each family is kept (the family store). */
export type FamilyColours = {
  base(family: string): string | undefined;
  setBase(family: string, colour: string): void;
};

export type AutoColourStore = {
  get(sessionId: string): string | null;
  /**
   * Gives every read session (`sessions`: those with a start time) without a colour one, oldest first.
   * `presentIds` are all sessions that exist, read or not: only stored colours of ids outside it are forgotten,
   * and the stored colours of present but unread sessions count as taken. `families`: where the family bases are kept;
   * absent, families are not looked at.
   */
  assign(sessions: readonly AutoColourInput[], presentIds: readonly string[], families?: FamilyColours): void;
};

const byCreation = (a: AutoColourInput, b: AutoColourInput): number => a.startedAtMs - b.startedAtMs || a.id.localeCompare(b.id);

/** The colour each session shows: the user's pick, else its automatic colour. */
function shownColours(sessions: readonly AutoColourInput[], colors: Readonly<Record<string, string>>): string[] {
  return sessions.flatMap((session) => {
    const shown = session.userColor ?? colors[session.id];
    return shown === undefined ? [] : [shown];
  });
}

/** One run of `assign`: the colours as they become, the colours shown, and each family's base and colours in use. */
type Run = { next: Record<string, string>; taken: string[]; bases: Map<string, string>; used: Map<string, string[]>; families: FamilyColours };

/** The base of a family: kept, else the colour its oldest chat already has, else a new colour far from all shown. */
function baseOf(run: Run, family: string, session: AutoColourInput): string {
  const known = run.bases.get(family) ?? run.families.base(family);
  const base = known ?? run.next[session.id] ?? pickAutoColour(run.taken);
  if (known === undefined) {
    run.families.setBase(family, base);
    if (!run.taken.includes(base)) run.taken.push(base);
  }
  run.bases.set(family, base);
  return base;
}

const keepsItsColour = (run: Run, session: AutoColourInput, family: string): boolean => {
  const colour = run.next[session.id];
  return colour !== undefined && familyColours(run.bases.get(family) ?? "").includes(colour);
};

/** Chats of a family: a kept colour of the family's hue stays; every other chat takes the next free family colour. */
function assignFamilies(run: Run, members: readonly (AutoColourInput & { family: string })[]): void {
  for (const session of members) baseOf(run, session.family, session);
  const fresh = members.filter((session) => !keepsItsColour(run, session, session.family));
  for (const session of members.filter((member) => !fresh.includes(member))) run.used.set(session.family, [...(run.used.get(session.family) ?? []), run.next[session.id] ?? ""]);
  for (const session of fresh) {
    const used = run.used.get(session.family) ?? [];
    const colour = pickFamilyColour(run.bases.get(session.family) ?? "", used);
    run.next[session.id] = colour;
    run.used.set(session.family, [...used, colour]);
    if (session.userColor === null) run.taken.push(colour);
  }
}

const hasFamily = (session: AutoColourInput): session is AutoColourInput & { family: string } => typeof session.family === "string";

export function createAutoColourStore(path: string): AutoColourStore {
  let colors: Record<string, string> = readJsonState(path, fileSchema, "auto colour store", { colors: {} }).colors;
  return {
    get: (sessionId): string | null => colors[sessionId] ?? null,
    assign(sessions, presentIds, families): void {
      if (presentIds.length === 0) return;
      const present = new Set(presentIds);
      const next: Record<string, string> = Object.fromEntries(Object.entries(colors).filter(([id]) => present.has(id)));
      const read = new Set(sessions.map((session) => session.id));
      const unread = Object.entries(next).filter(([id]) => !read.has(id)).map(([, colour]) => colour);
      const run: Run = { next, taken: [...shownColours(sessions, next), ...unread], bases: new Map(), used: new Map(), families: families ?? { base: () => undefined, setBase: () => undefined } };
      const ordered = sessions.toSorted(byCreation);
      if (families !== undefined) assignFamilies(run, ordered.filter(hasFamily));
      for (const session of ordered.filter((candidate) => (families === undefined || !hasFamily(candidate)) && next[candidate.id] === undefined)) {
        const colour = pickAutoColour(run.taken);
        next[session.id] = colour;
        if (session.userColor === null) run.taken.push(colour);
      }
      if (JSON.stringify(next) === JSON.stringify(colors)) return;
      writeJsonState(path, { colors: Object.fromEntries(Object.entries(next).toSorted(([a], [b]) => a.localeCompare(b))) });
      colors = next;
    },
  };
}
