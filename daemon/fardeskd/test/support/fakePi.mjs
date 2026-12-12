#!/usr/bin/env node
// A pi that speaks the rpc protocol (`pi --mode rpc`, JSON lines on stdin/stdout) and writes real session files in the
// documented tree format (version 3), for the tests of the pi adapter. Switches by environment:
//   FAKE_PI_LOG=<file>     appends every command it receives (and its arguments) as a JSON line
//   FAKE_PI_TURN_MS=<ms>   how long a turn takes (default 30)
//   FAKE_PI_IGNORE_EOF=1   does not end when stdin closes (ends only on a signal)
//   FAKE_PI_NO_ID=1        answers get_state without a session id
//   FAKE_PI_SILENT=1       reads commands and never answers
//   FAKE_PI_STREAMING=1    reports a turn that is running when asked for its state
//   FAKE_PI_OTHER_ID=1     reports another session id than the file it was asked to resume
//   FAKE_PI_NO_FILE=1      never writes the session file
//   FAKE_PI_EXIT=<code>    ends at once with this code, before it answers anything (after writing FAKE_PI_STDERR, if set)
//   FAKE_PI_STDERR=<text>  written to its error output first
//   FAKE_PI_DIE_ON=<type>[:<message>]  ends with code 3 (after writing FAKE_PI_STDERR) on the first command of this type
//                          (and with this message, when given), without answering it
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";

const args = process.argv.slice(2);
const log = (entry) => { if (process.env.FAKE_PI_LOG) appendFileSync(process.env.FAKE_PI_LOG, `${JSON.stringify(entry)}\n`); };
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);

if (args.includes("--version")) {
  process.stdout.write("9.9.9\n");
  process.exit(0);
}
log({ args, cwd: process.cwd() });
// the exit waits for the text to be written (a pipe can be written asynchronously); nothing is answered until then
if (process.env.FAKE_PI_EXIT) process.stderr.write(process.env.FAKE_PI_STDERR ?? "", () => process.exit(Number(process.env.FAKE_PI_EXIT)));

const resumeFile = valueOf("--session");
const sessionDir = valueOf("--session-dir") ?? join(process.cwd(), ".fake-pi");
const header = resumeFile ? JSON.parse(readFileSync(resumeFile, "utf8").split("\n")[0]) : null;
const id = header?.id ?? randomUUID();
const file = resumeFile ?? join(sessionDir, "--fake--", `2026-01-01T00-00-00-000Z_${id}.jsonl`);
const turnMs = Number(process.env.FAKE_PI_TURN_MS ?? 30);

let counter = 0;
let leaf = null;
let timer = null;
let streaming = false;
const send = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

const append = (record) => {
  if (process.env.FAKE_PI_NO_FILE) return;
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ type: "session", version: 3, id, timestamp: new Date().toISOString(), cwd: process.cwd() })}\n`);
  }
  counter += 1;
  const entry = { ...record, id: `f${String(counter).padStart(7, "0")}`, parentId: leaf, timestamp: new Date().toISOString() };
  leaf = entry.id;
  appendFileSync(file, `${JSON.stringify(entry)}\n`);
};

if (resumeFile) {
  const last = readFileSync(resumeFile, "utf8").trim().split("\n").map((line) => JSON.parse(line)).filter((entry) => entry.id).at(-1);
  leaf = last?.id ?? null;
}

const settle = () => {
  streaming = false;
  send({ type: "agent_end" });
  send({ type: "agent_settled" });
};

const startTurn = (text) => {
  streaming = true;
  append({ type: "message", message: { role: "user", content: [{ type: "text", text }] } });
  send({ type: "agent_start" });
  timer = setTimeout(() => {
    append({ type: "message", message: { role: "assistant", content: [{ type: "text", text: `Done: ${text}` }], stopReason: "stop" } });
    settle();
  }, turnMs);
};

const handlers = {
  get_state: () => ({
    ...(process.env.FAKE_PI_NO_ID ? {} : { sessionId: process.env.FAKE_PI_OTHER_ID ? randomUUID() : id }),
    sessionFile: file,
    isStreaming: streaming || Boolean(process.env.FAKE_PI_STREAMING),
  }),
  prompt: (command) => {
    if (streaming) return { disposition: command.streamingBehavior ?? "rejected" };
    startTurn(command.message);
    return { disposition: "started" };
  },
  abort: () => {
    if (timer !== null) clearTimeout(timer);
    if (streaming) {
      append({ type: "message", message: { role: "assistant", content: [], stopReason: "aborted", errorMessage: "Request was aborted" } });
      settle();
    }
    return {};
  },
};

send({ type: "extension_ready" });
const reader = createInterface({ input: process.stdin });
reader.on("line", (line) => {
  const command = JSON.parse(line);
  log(command);
  if (process.env.FAKE_PI_SILENT || process.env.FAKE_PI_EXIT) return;
  const [dieType, dieMessage] = (process.env.FAKE_PI_DIE_ON ?? "").split(":");
  if (command.type === dieType && (dieMessage === undefined || command.message === dieMessage)) {
    process.stderr.write(process.env.FAKE_PI_STDERR ?? "", () => process.exit(3));
    return;
  }
  const handler = handlers[command.type];
  if (handler === undefined) send({ type: "response", id: command.id, command: command.type, success: false, error: `unknown command ${command.type}` });
  else send({ type: "response", id: command.id, command: command.type, success: true, data: handler(command) });
});
reader.on("close", () => {
  if (!process.env.FAKE_PI_IGNORE_EOF) process.exit(0);
});
if (process.env.FAKE_PI_IGNORE_EOF) setInterval(() => undefined, 1000);
process.on("SIGTERM", () => process.exit(143));
