// The thread index of a Codex home: `state_<n>.sqlite`, table `threads`, opened read only. Also the writer locks
// (`thread-writer-locks/<thread-id>.lock`): one empty file per thread that a Codex process has loaded right now.
import { existsSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isAbsolute, join } from "node:path";
import { z } from "zod";

const STATE_FILE = /^state_(\d+)\.sqlite$/;
const LOCK_FILE = /^([^.][^/]*)\.lock$/;
const LOCKS_DIR = "thread-writer-locks";
/** The `source` of a thread started by another thread (a sub-agent) is a JSON object; those are not chats. */
const SUB_AGENT_SOURCE = '{"subagent"%';

/**
 * How much of a thread's title, name and first message is read. Codex keeps the whole first prompt there (one owner
 * machine: 25 MB for 200 chats, one title of 902 KB), while a title shows `summaryMaxChars` (80) after cleaning: reading
 * and cleaning the rest kept the daemon busy for seconds per refresh (#435). Room for leading space and a first line.
 */
export const TITLE_SOURCE_CHARS = 2000;
const head = (column: string): string => `substr(${column}, 1, ${TITLE_SOURCE_CHARS}) AS ${column}`;
const columns = `id, rollout_path, cwd, ${head("title")}, ${head("name")}, ${head("first_user_message")}, model, created_at_ms, updated_at_ms`;
const rowSchema = z.object({
  id: z.string().min(1),
  rollout_path: z.string().min(1),
  cwd: z.string(),
  title: z.string(),
  name: z.string().nullable(),
  first_user_message: z.string(),
  model: z.string().nullable(),
  created_at_ms: z.number(),
  updated_at_ms: z.number(),
});

export type CodexThread = {
  id: string;
  rolloutPath: string;
  cwd: string;
  title: string;
  name: string | null;
  firstUserMessage: string;
  model: string | null;
  createdAtMs: number;
  updatedAtMs: number;
};

/** The newest state database of the home (Codex moves to `state_6` ... with its schema), or null when there is none. */
export function stateDatabase(home: string): string | null {
  const versions = existsSync(home) ? readdirSync(home).flatMap((name) => STATE_FILE.exec(name)?.[1] ?? []).map(Number) : [];
  const newest = versions.length === 0 ? null : Math.max(...versions);
  return newest === null ? null : join(home, `state_${newest}.sqlite`);
}

/** Thread ids a Codex process has loaded. A crashed process may leave its lock behind. */
export function lockedThreadIds(home: string): Set<string> {
  const dir = join(home, LOCKS_DIR);
  if (!existsSync(dir)) return new Set();
  return new Set(readdirSync(dir).flatMap((name) => LOCK_FILE.exec(name)?.[1] ?? []));
}

function toThread(home: string, row: z.infer<typeof rowSchema>): CodexThread {
  return {
    id: row.id,
    rolloutPath: isAbsolute(row.rollout_path) ? row.rollout_path : join(home, row.rollout_path),
    cwd: row.cwd,
    title: row.title,
    name: row.name,
    firstUserMessage: row.first_user_message,
    model: row.model,
    createdAtMs: row.created_at_ms,
    updatedAtMs: row.updated_at_ms,
  };
}

const placeholders = (count: number): string => Array.from({ length: count }, () => "?").join(", ");

/**
 * The `limit` newest chats of the home plus the `alsoIds` (threads that are loaded right now). Archived chats and
 * sub-agent threads are left out. A home without a state database lists nothing.
 */
export function readThreads(home: string, limit: number, alsoIds: ReadonlySet<string>): CodexThread[] {
  const file = stateDatabase(home);
  if (file === null) return [];
  const database = new DatabaseSync(file, { readOnly: true });
  try {
    const base = `SELECT ${columns} FROM threads WHERE archived = 0 AND source NOT LIKE ?`;
    const newest = database.prepare(`${base} ORDER BY updated_at_ms DESC LIMIT ?`).all(SUB_AGENT_SOURCE, limit);
    const ids = [...alsoIds];
    const loaded = database.prepare(`${base} AND id IN (${placeholders(ids.length)})`).all(SUB_AGENT_SOURCE, ...ids);
    // a row that does not fit (a column a newer Codex leaves NULL) is left out: one odd chat must not hide its whole home
    const rows = [...newest, ...loaded].flatMap((row) => { const parsed = rowSchema.safeParse(row); return parsed.success ? [parsed.data] : []; });
    const byId = new Map(rows.map((row) => toThread(home, row)).map((thread) => [thread.id, thread]));
    return [...byId.values()].sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  } finally {
    database.close();
  }
}
