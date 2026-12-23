#!/usr/bin/env node
// A stand-in claude executable that speaks the Agent SDK stream-json protocol just far enough to send dialogs.
// FAKE_SESSION_ID: the session id it reports. FAKE_DIALOGS: JSON array of { id, kind, payload, cancelAfterMs? } sent as request_user_dialog control requests
// after the first user message. Every line the SDK writes to stdin is appended to FAKE_DIALOG_LOG, when that is set (one JSON per line).
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

if (process.argv.includes("--version")) {
  process.stdout.write("2.1.330 (fake)\n");
  process.exit(0);
}

// Like Claude Code: `--session-id=<id>` wins, and the process registers in `<home>/sessions/<pid>.json` as soon as it runs.
const ID_OPTION = "--session-id=";
const SESSION_ID = process.argv.find((arg) => arg.startsWith(ID_OPTION))?.slice(ID_OPTION.length) ?? process.env.FAKE_SESSION_ID;
const claudeHome = process.env.CLAUDE_CONFIG_DIR;
if (claudeHome !== undefined && SESSION_ID !== undefined) {
  mkdirSync(join(claudeHome, "sessions"), { recursive: true });
  const now = Date.now();
  const entry = { pid: process.pid, sessionId: SESSION_ID, cwd: process.cwd(), status: "idle", kind: "interactive", entrypoint: "sdk-ts", startedAt: now, updatedAt: now };
  writeFileSync(join(claudeHome, "sessions", `${process.pid}.json`), JSON.stringify(entry));
}
const log = process.env.FAKE_DIALOG_LOG;
const dialogs = JSON.parse(process.env.FAKE_DIALOGS ?? "[]");
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
let started = false;

// FAKE_TOOLS: JSON array of { id, tool, input } sent as can_use_tool control requests, like Claude Code asking before a tool runs.
const tools = JSON.parse(process.env.FAKE_TOOLS ?? "[]");

function sendTools() {
  for (const call of tools) {
    send({ type: "control_request", request_id: call.id, request: { subtype: "can_use_tool", tool_name: call.tool, input: call.input, tool_use_id: `toolu_${call.id}` } });
  }
}

function sendDialogs() {
  send({ type: "system", subtype: "init", session_id: SESSION_ID, uuid: "00000000-0000-4000-8000-0000000000a1", cwd: process.cwd(), tools: [], model: "fake", permissionMode: "default" });
  sendTools();
  for (const dialog of dialogs) {
    send({ type: "control_request", request_id: dialog.id, request: { subtype: "request_user_dialog", dialog_kind: dialog.kind, payload: dialog.payload } });
    if (dialog.cancelAfterMs !== undefined) setTimeout(() => send({ type: "control_cancel_request", request_id: dialog.id }), dialog.cancelAfterMs);
  }
}

// FAKE_SILENT=1: a claude that runs and never answers, not even the start handshake (a hung MCP server, a login prompt).
const silent = process.env.FAKE_SILENT === "1";
// /clear starts a new conversation under a new id (reported by the next init frame); /compact ends with a compact boundary.
let clears = 0;
function sendCommandResult(command) {
  if (command === "/clear") {
    clears += 1;
    send({ type: "system", subtype: "init", session_id: `${SESSION_ID}-cleared-${clears}`, uuid: "00000000-0000-4000-8000-0000000000a2", cwd: process.cwd(), tools: [], model: "fake", permissionMode: "default" });
  } else {
    send({ type: "system", subtype: "compact_boundary", session_id: SESSION_ID, uuid: "00000000-0000-4000-8000-0000000000a3", compact_metadata: { trigger: "manual", pre_tokens: 0 } });
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  if (log !== undefined) appendFileSync(log, `${line}\n`);
  const message = JSON.parse(line);
  if (silent) return;
  if (message.type === "user" && (message.message.content === "/clear" || message.message.content === "/compact")) {
    sendCommandResult(message.message.content);
  } else if (message.type === "control_request") {
    send({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: {} } });
  } else if (message.type === "user" && !started) {
    started = true;
    sendDialogs();
  }
});
