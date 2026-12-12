// The Codex thread index (state_5.sqlite) with the columns the daemon reads. One place for the test home (codexHome.ts)
// and the fake codex executable (fakeCodex.mjs), so the two fakes can never disagree on a column.

/** Creates the table when it is not there yet. */
export const THREADS_SCHEMA = "CREATE TABLE IF NOT EXISTS threads (id TEXT PRIMARY KEY, rollout_path TEXT NOT NULL, cwd TEXT NOT NULL, title TEXT NOT NULL, name TEXT, first_user_message TEXT NOT NULL DEFAULT '', model TEXT, created_at_ms INTEGER NOT NULL, updated_at_ms INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL)";

/**
 * @typedef {{ id: string, rolloutPath: string, cwd: string, title: string, name: string | null, firstUserMessage: string, model: string | null, createdAtMs: number, updatedAtMs: number, archived: boolean, source: string }} ThreadRow
 */

/**
 * Writes one thread row into the index.
 * @param {import("node:sqlite").DatabaseSync} database
 * @param {ThreadRow} row
 * @returns {void}
 */
export function insertThreadRow(database, row) {
  database
    .prepare("INSERT INTO threads (id, rollout_path, cwd, title, name, first_user_message, model, created_at_ms, updated_at_ms, archived, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(row.id, row.rolloutPath, row.cwd, row.title, row.name, row.firstUserMessage, row.model, row.createdAtMs, row.updatedAtMs, row.archived ? 1 : 0, row.source);
}
