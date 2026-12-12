// Which sessions clients (app, CLI, hub) see: ongoing and recent ones. Every live session that works, waits or moved
// lately, plus only the newest ended ones of the last days. Pinned sessions always stay. On 2026-11-16 the three machines reported 436 sessions, 415 of them ended and 269 from test
// folders; each hub probe re-sent that whole list to the phone. The coordinator still reads the full store.
import { existsSync } from "node:fs";
import type { SessionSummary } from "../contract/schema.js";
import { isInsideOrEqual } from "../core/paths.js";
import { MS_PER_HOUR } from "../core/time.js";

/** The name the app gives the helper chat that "Fix it" starts ("Fix it: <title>"): once ended it has done its job. */
export const FIX_IT_NAME_PREFIX = "Fix it: ";

/**
 * endedWithinHours / maxEnded: the window and cap for ended sessions. hiddenRoots: folders whose ended sessions
 * are clutter (the OS temp dirs test runs use, the coordinator's own folder: its old sessions are not projects).
 */
export type ListRules = {
  now: number;
  endedWithinHours: number;
  /** A live session that only sits there (idle, nothing in the background) for this long leaves the list until it moves again. */
  quietAfterHours: number;
  maxEnded: number;
  hiddenRoots: readonly string[];
  /** Ids the user removed from the list: an ended session of them is left out, also when pinned; a session that runs again is shown. */
  hiddenIds?: ReadonlySet<string>;
  /** Defaults to the real file system; a parameter so a test can count the lookups. */
  folderExists?: (path: string) => boolean;
};

/** A session in a hidden root or in one of its folders. Kept under this name for the files that still import it from here. */
export const isUnder = isInsideOrEqual;

const ageMs = (session: SessionSummary, rules: ListRules): number => rules.now - Date.parse(session.updatedAt);

/** A live session nobody is waiting on and that has not moved for the quiet limit: a tab left open, not ongoing work. */
function isQuiet(session: SessionSummary, rules: ListRules): boolean {
  return session.status === "idle" && session.background === 0 && ageMs(session, rules) >= rules.quietAfterHours * MS_PER_HOUR;
}

function worthListing(session: SessionSummary, rules: ListRules): boolean {
  if (rules.hiddenRoots.some((root) => isInsideOrEqual(session.cwd, root))) return false;
  if (session.label.name?.startsWith(FIX_IT_NAME_PREFIX) === true) return false;
  if (ageMs(session, rules) > rules.endedWithinHours * MS_PER_HOUR) return false;
  return (rules.folderExists ?? existsSync)(session.cwd);
}

export function visibleSessions(sessions: SessionSummary[], rules: ListRules): SessionSummary[] {
  const isHidden = (session: SessionSummary): boolean => session.status === "ended" && rules.hiddenIds?.has(session.id) === true;
  const newestEnded = sessions.filter((session) => session.status === "ended" && !isHidden(session)).toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const kept = new Set<string>();
  for (const session of newestEnded) {
    if (kept.size >= rules.maxEnded) break;
    if (worthListing(session, rules)) kept.add(session.id);
  }
  const listed = (session: SessionSummary): boolean => (session.status === "ended" ? kept.has(session.id) : !isQuiet(session, rules));
  return sessions.filter((session) => !isHidden(session) && (session.label.pinned || listed(session)));
}
