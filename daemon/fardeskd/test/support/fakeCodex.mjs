#!/usr/bin/env node
// A codex that does what `codex exec --json` and `codex exec resume --json` do, for the tests of the Codex adapter: one
// turn, JSON lines on stdout, then exit. It writes what the real one writes into $CODEX_HOME: the thread row in
// `state_5.sqlite`, the rollout file, and the writer lock while the turn runs. Switches by environment:
//   FAKE_CODEX_LOG=<file>      appends {args, cwd, stdin, codexHome} of every run as a JSON line
//   FAKE_CODEX_TURN_MS=<ms>    how long a turn takes (default 30)
//   FAKE_CODEX_FAIL=1          prints an error on stderr and exits 1 before it names a thread
//   FAKE_CODEX_HANG=1          prints nothing and never ends (until a signal)
//   FAKE_CODEX_NO_INDEX=1      names the thread but never writes it into the thread index
//   FAKE_CODEX_IGNORE_SIGINT=1 does not end on SIGINT (only on SIGTERM)
import { appendFileSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("codex-cli 9.9.9\n");
  process.exit(0);
}

const resuming = args[0] === "exec" && args[1] === "resume";
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const stdin = readFileSync(0, "utf8").trim();
const codexHome = process.env.CODEX_HOME;
const log = (entry) => { if (process.env.FAKE_CODEX_LOG) appendFileSync(process.env.FAKE_CODEX_LOG, `${JSON.stringify(entry)}\n`); };
log({ args, cwd: process.cwd(), stdin, codexHome });

if (process.env.FAKE_CODEX_FAIL) {
  process.stderr.write("fake codex: not logged in\n");
  process.exit(1);
}
if (process.env.FAKE_CODEX_HANG) setInterval(() => undefined, 1000);
else run();

function run() {
  const id = resuming ? args.at(args.indexOf("-") - 1) : randomUUID();
  const cwd = flag("-C") ?? process.cwd();
  const rollout = join(codexHome, "sessions", `rollout-${id}.jsonl`);
  const lock = join(codexHome, "thread-writer-locks", `${id}.lock`);
  const turnId = randomUUID();
  const stamp = () => new Date().toISOString();
  const line = (type, payload) => appendFileSync(rollout, `${JSON.stringify({ timestamp: stamp(), type, payload })}\n`);
  const item = (kind, text) => line("event_msg", { type: "item_completed", item: { type: kind, content: [{ text }] } });
  mkdirSync(join(codexHome, "sessions"), { recursive: true });
  mkdirSync(join(codexHome, "thread-writer-locks"), { recursive: true });
  if (!resuming) {
    writeFileSync(rollout, "");
    line("session_meta", { id, cwd, timestamp: stamp() });
    writeIndex(id, rollout, cwd);
  }
  writeFileSync(lock, "");
  line("event_msg", { type: "task_started", turn_id: turnId });
  item("UserMessage", stdin);
  const finish = (aborted) => {
    if (aborted) line("event_msg", { type: "turn_aborted", turn_id: turnId });
    else {
      item("AgentMessage", `Done: ${stdin}`);
      line("event_msg", { type: "task_complete", turn_id: turnId });
      process.stdout.write(`${JSON.stringify({ type: "item.completed", item: { id: "item_0", type: "agent_message", text: `Done: ${stdin}` } })}\n{"type":"turn.completed","usage":{}}\n`);
    }
    unlinkSync(lock);
    process.exit(aborted ? 130 : 0);
  };
  const timer = setTimeout(() => finish(false), Number(process.env.FAKE_CODEX_TURN_MS ?? 30));
  if (!process.env.FAKE_CODEX_IGNORE_SIGINT) process.on("SIGINT", () => { clearTimeout(timer); finish(true); });
  process.on("SIGTERM", () => process.exit(143));
  // told only now: a signal that follows the first line finds its handler in place
  process.stdout.write(`${JSON.stringify({ type: "thread.started", thread_id: id })}\n{"type":"turn.started"}\n`);
}

function writeIndex(id, rollout, cwd) {
  if (process.env.FAKE_CODEX_NO_INDEX) return;
  const { DatabaseSync } = loadSqlite();
  const database = new DatabaseSync(join(codexHome, "state_5.sqlite"));
  database.exec("CREATE TABLE IF NOT EXISTS threads (id TEXT PRIMARY KEY, rollout_path TEXT NOT NULL, cwd TEXT NOT NULL, title TEXT NOT NULL, name TEXT, first_user_message TEXT NOT NULL DEFAULT '', model TEXT, created_at_ms INTEGER NOT NULL, updated_at_ms INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL)");
  const now = Date.now();
  database.prepare("INSERT INTO threads (id, rollout_path, cwd, title, name, first_user_message, model, created_at_ms, updated_at_ms, archived, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'exec')").run(id, rollout, cwd, "", null, stdin, null, now, now);
  database.close();
}

function loadSqlite() {
  return process.getBuiltinModule("node:sqlite");
}
