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

const columns = "id, rollout_path, cwd, title, name, first_user_message, model, created_at_ms, updated_at_ms";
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
    const byId = new Map([...newest, ...loaded].map((row) => toThread(home, rowSchema.parse(row))).map((thread) => [thread.id, thread]));
    return [...byId.values()].sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  } finally {
    database.close();
  }
}
