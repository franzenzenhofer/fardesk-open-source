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

/** What a row of a known chat must also say: an empty value here would take it out of the list's own filter unseen. */
const knownSchema = rowSchema.extend({ archived: z.number(), source: z.string() });

/** A row that does not fit: its chat id where it still says one, and the columns at fault (never their content). */
export type RejectedRow = { id: string | null; fields: string[] };

export type ThreadRead = {
  threads: CodexThread[];
  rejected: RejectedRow[];
  /** The `known` ids whose row may be one of the rejected ones: still there, so not to be taken as removed. */
  uncertain: Set<string>;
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

type Row = Record<string, unknown>;

const idOf = (row: Row): string | null => (typeof row["id"] === "string" && row["id"] !== "" ? row["id"] : null);

/** Archived or a sub-agent thread: a known chat that is one now has left the list for good. */
const leftTheList = (row: Row): boolean => row["archived"] === 1 || (typeof row["source"] === "string" && row["source"].startsWith('{"subagent"'));

const rejectedRow = (row: Row, error: z.ZodError): RejectedRow => ({ id: idOf(row), fields: error.issues.map((issue) => issue.path.join(".")) });

type Queried = { listed: Row[]; known: Row[] };

/** The listed rows (newest and loaded) and, unfiltered, the rows of the chats listed before. */
function queryRows(database: DatabaseSync, limit: number, alsoIds: ReadonlySet<string>, knownIds: ReadonlySet<string>): Queried {
  const base = `SELECT ${columns} FROM threads WHERE archived = 0 AND source NOT LIKE ?`;
  const newest = database.prepare(`${base} ORDER BY updated_at_ms DESC LIMIT ?`).all(SUB_AGENT_SOURCE, limit);
  const ids = [...alsoIds];
  const loaded = database.prepare(`${base} AND id IN (${placeholders(ids.length)})`).all(SUB_AGENT_SOURCE, ...ids);
  const known = database.prepare(`SELECT ${columns}, archived, source FROM threads WHERE id IN (${placeholders(knownIds.size)})`).all(...knownIds);
  return { listed: [...newest, ...loaded], known };
}

/** A row that does not fit (a column a newer Codex leaves NULL) is set apart: one odd chat must not hide its whole home. */
function judge(home: string, { listed, known }: Queried, knownIds: ReadonlySet<string>): ThreadRead {
  const threads = new Map<string, CodexThread>();
  const rejected = new Map<string | Row, RejectedRow>();
  for (const row of listed) {
    const parsed = rowSchema.safeParse(row);
    if (parsed.success) threads.set(parsed.data.id, toThread(home, parsed.data));
    else rejected.set(idOf(row) ?? row, rejectedRow(row, parsed.error));
  }
  for (const row of known.filter((candidate) => !leftTheList(candidate))) {
    const parsed = knownSchema.safeParse(row);
    if (!parsed.success) rejected.set(idOf(row) ?? row, rejectedRow(row, parsed.error));
  }
  // a rejected row without an id may be any known chat that the index no longer names
  const nameless = [...rejected.values()].some((row) => row.id === null);
  const found = new Set(known.map(idOf));
  const uncertain = new Set([...knownIds].filter((id) => rejected.has(id) || (nameless && !found.has(id))));
  return { threads: [...threads.values()].sort((a, b) => b.updatedAtMs - a.updatedAtMs), rejected: [...rejected.values()], uncertain };
}

/**
 * The `limit` newest chats of the home plus the `alsoIds` (threads that are loaded right now). Archived chats and
 * sub-agent threads are left out. `knownIds` (chats listed before) are looked up by id as well, to tell a row that no
 * longer fits from a removed one; they add nothing to the list. A home without a state database lists nothing.
 */
export function readThreads(home: string, limit: number, alsoIds: ReadonlySet<string>, knownIds: ReadonlySet<string> = new Set()): ThreadRead {
  const file = stateDatabase(home);
  if (file === null) return { threads: [], rejected: [], uncertain: new Set() };
  const database = new DatabaseSync(file, { readOnly: true });
  try {
    return judge(home, queryRows(database, limit, alsoIds, knownIds), knownIds);
  } finally {
    database.close();
  }
}
