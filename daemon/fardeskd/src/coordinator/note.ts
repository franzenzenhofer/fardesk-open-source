// What Fardesk itself says in the Coordinator's chat: a note to the Coordinator (it answers), or a mark for the owner (a
// line in the chat, no answer). Neither is a word of the owner, so both are shown as small system lines.
import { randomUUID } from "node:crypto";
import type { Activity } from "../contract/schema.js";

type SystemRow = Extract<Activity, { kind: "system" }>;

const NOTE_PREFIX = "(Fardesk) ";
const PLACE_PREFIX = "computer:";
/** The text of a note as it is sent to the Coordinator. */
export const noteText = (text: string): string => `${NOTE_PREFIX}${text}`;

/** A row as the chat shows it: a note Claude Code wrote down as the owner's prompt becomes a system line. */
export function shownRow(activity: Activity): Activity {
  if (activity.kind !== "user" || !activity.text.startsWith(NOTE_PREFIX)) return activity;
  return { id: activity.id, ts: activity.ts, kind: "system", text: activity.text.slice(NOTE_PREFIX.length) };
}

/** What the owner asked for with a tap: "clear" and "forget" are fresh starts, "compact" is not. */
export type MarkKind = "clear" | "compact" | "forget";
const MARKS: Record<MarkKind, string> = {
  clear: "Cleared. The Coordinator starts fresh and keeps its memory.",
  compact: "Conversation compacted",
  forget: "Everything before this was forgotten.",
};

export const markRow = (kind: MarkKind, at: Date): SystemRow => ({ id: `${kind}-${randomUUID()}`, ts: at.toISOString(), kind: "system", text: MARKS[kind] });
/** A note no conversation took: the owner reads it as a line in the chat. */
export const lineRow = (text: string, at: Date): SystemRow => ({ id: `line-${randomUUID()}`, ts: at.toISOString(), kind: "system", text });
/** Where a row was said that is in no conversation: on this computer. */
export const placeOf = (machine: string): string => `${PLACE_PREFIX}${machine}`;
export const isPlace = (piece: string): boolean => piece.startsWith(PLACE_PREFIX);

const isMark = (row: Activity, kind: MarkKind): boolean => row.kind === "system" && row.id.startsWith(`${kind}-`);
/** Nothing said before this row may come back. */
export const isForgetMark = (row: Activity): boolean => isMark(row, "forget");
const isFreshStart = (row: Activity): boolean => isMark(row, "clear") || isForgetMark(row);

/** The rows since the owner last asked for a fresh start: all a next piece may be told of. */
export const sinceFreshStart = (rows: readonly Activity[]): readonly Activity[] => rows.slice(rows.findLastIndex(isFreshStart) + 1);
