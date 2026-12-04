// A real Codex home in a temp dir for tests: a SQLite thread index (the columns the daemon reads), rollout files, writer locks.
import { appendFileSync, copyFileSync, mkdirSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { fixturePath, makeTempDir } from "./env.js";

export type ThreadSpec = {
  id: string;
  /** The rollout file's lines, or a fixture file name under test/fixtures/codex to copy. */
  rollout?: string[] | { fixture: string };
  cwd?: string;
  title?: string;
  name?: string | null;
  firstUserMessage?: string;
  model?: string | null;
  createdAtMs?: number;
  updatedAtMs?: number;
  archived?: boolean;
  source?: string;
  locked?: boolean;
  /** Store the rollout path relative to the home, as an older Codex may. */
  relativePath?: boolean;
};

export type CodexTestHome = {
  dir: string;
  addThread(spec: ThreadSpec): string;
  lock(id: string): void;
  unlock(id: string): void;
  /** Takes the chat out of the thread index. */
  removeThread(id: string): void;
  append(id: string, lines: string[]): void;
  rolloutPath(id: string): string;
};

const SCHEMA = `CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT NOT NULL, cwd TEXT NOT NULL, title TEXT NOT NULL, name TEXT, first_user_message TEXT NOT NULL DEFAULT '', model TEXT, created_at_ms INTEGER NOT NULL, updated_at_ms INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL)`;

const record = (type: string, payload: Record<string, unknown>, timestamp: string): string => JSON.stringify({ timestamp, type, payload });

export const codexLine = {
  meta: (id: string, cwd: string, timestamp: string): string => record("session_meta", { id, cwd, timestamp }, timestamp),
  context: (model: string, timestamp: string, cwd?: string): string => record("turn_context", { model, ...(cwd === undefined ? {} : { cwd }) }, timestamp),
  started: (turn: string, timestamp: string): string => record("event_msg", { type: "task_started", turn_id: turn }, timestamp),
  complete: (turn: string, timestamp: string): string => record("event_msg", { type: "task_complete", turn_id: turn }, timestamp),
  aborted: (turn: string, timestamp: string): string => record("event_msg", { type: "turn_aborted", turn_id: turn }, timestamp),
  item: (item: Record<string, unknown>, timestamp: string): string => record("event_msg", { type: "item_completed", item }, timestamp),
  message: (role: string, text: string, timestamp: string): string => record("response_item", { type: "message", role, content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] }, timestamp),
};

function writeRollout(path: string, rollout: ThreadSpec["rollout"]): void {
  if (rollout === undefined) return;
  if ("fixture" in rollout) copyFileSync(fixturePath("codex", rollout.fixture), path);
  else writeFileSync(path, `${rollout.join("\n")}\n`);
}

function insertThread(database: DatabaseSync, spec: ThreadSpec, path: string, updatedAtMs: number): void {
  const stored = spec.relativePath === true ? join("sessions", `rollout-${spec.id}.jsonl`) : path;
  database
    .prepare("INSERT INTO threads (id, rollout_path, cwd, title, name, first_user_message, model, created_at_ms, updated_at_ms, archived, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(spec.id, stored, spec.cwd ?? "/work/project", spec.title ?? "", spec.name ?? null, spec.firstUserMessage ?? "", spec.model ?? null, spec.createdAtMs ?? updatedAtMs - 60_000, updatedAtMs, spec.archived === true ? 1 : 0, spec.source ?? "cli");
}

export function createCodexHome(): CodexTestHome {
  const dir = makeTempDir("fd-codex-");
  mkdirSync(join(dir, "thread-writer-locks"), { recursive: true });
  const database = new DatabaseSync(join(dir, "state_5.sqlite"));
  database.exec(SCHEMA);
  const rolloutPath = (id: string): string => join(dir, "sessions", `rollout-${id}.jsonl`);
  const lockFile = (id: string): string => join(dir, "thread-writer-locks", `${id}.lock`);
  const lock = (id: string): void => { writeFileSync(lockFile(id), ""); };
  return {
    dir,
    rolloutPath,
    lock,
    removeThread: (id): void => { database.prepare("DELETE FROM threads WHERE id = ?").run(id); },
    unlock: (id): void => { unlinkSync(lockFile(id)); },
    append: (id, lines): void => { appendFileSync(rolloutPath(id), `${lines.join("\n")}\n`); },
    addThread(spec): string {
      mkdirSync(join(dir, "sessions"), { recursive: true });
      const path = rolloutPath(spec.id);
      writeRollout(path, spec.rollout);
      const updatedAtMs = spec.updatedAtMs ?? Date.now();
      insertThread(database, spec, path, updatedAtMs);
      if (spec.rollout !== undefined) utimesSync(path, updatedAtMs / 1000, updatedAtMs / 1000);
      if (spec.locked === true) lock(spec.id);
      return path;
    },
  };
}
