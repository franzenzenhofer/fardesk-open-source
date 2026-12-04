// Telling clients about feed rows: the same rule for every source that follows a file. A row counts as news when its id
// is new or its content changed (a tool call that got its result keeps its id), so it works whatever order or number of
// rows the fold hands out, and a chat that wakes up again is compared with what clients were last told.
import type { Activity } from "../contract/schema.js";

/** What clients were told about one chat: row id to the row as JSON. */
export type RowSnapshot = ReadonlyMap<string, string>;

/**
 * Publishes the rows that differ from `told` and returns what clients now know. `told` is null while the chat was never
 * followed: what its file holds then is the state, not news, so nothing is published.
 */
export function announceChangedRows(rows: readonly Activity[], told: RowSnapshot | null, publish: (row: Activity) => void): RowSnapshot {
  const now = new Map(rows.map((row): [string, string] => [row.id, JSON.stringify(row)]));
  if (told === null) return now;
  for (const row of rows) if (told.get(row.id) !== now.get(row.id)) publish(row);
  return now;
}
