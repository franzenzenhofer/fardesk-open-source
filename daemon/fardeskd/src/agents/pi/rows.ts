// The feed rows of a pi chat: the pieces of the records on the active branch, with every tool call joined to its result.
import type { Activity, ToolActivity } from "../../contract/schema.js";
import { baseName, cleanForTitle, firstLine, relativeToCwd, truncate } from "../../feed/text.js";
import { asStr } from "./json.js";
import type { Call, Piece } from "./pieces.js";

export type ToolResult = { error: boolean; durationMs: number | null };

export type PathNode = { id: string; ts: string; pieces: readonly Piece[] };

export type RowInput = {
  path: readonly PathNode[];
  results: ReadonlyMap<string, ToolResult>;
  /** Ids of the tool calls whose result may still come: those of the last assistant message of a turn that is open. */
  pending: ReadonlySet<string>;
  cwd: string;
};

const SUBJECT_MAX = 48;
const PATH_ARGS: readonly string[] = ["path", "file_path", "file"];
const SUBJECT_ARGS: readonly string[] = [...PATH_ARGS, "pattern", "query", "command"];
// Maps, not object literals: a tool name comes from the session file, and one named like a member of every object
// ("constructor") must not find that member.
const WRITE_VERBS: ReadonlyMap<string, string> = new Map([["edit", "Edited"], ["write", "Wrote"]]);
const VERBS: ReadonlyMap<string, readonly [string, string]> = new Map([
  ["bash", ["Running", "Ran"]],
  ["read", ["Reading", "Read"]],
  ["grep", ["Searching", "Searched"]],
  ["find", ["Finding", "Found"]],
  ["ls", ["Listing", "Listed"]],
]);
const DEFAULT_VERBS: readonly [string, string] = ["Using", "Used"];

const argOf = (call: Call, names: readonly string[]): string | null => names.map((name) => asStr(call.args[name])).find((value) => value !== null && value !== "") ?? null;

/** What the call acted on: a file name for file tools, the first line of a command, else the tool's name. */
function subjectOf(call: Call): string {
  const path = argOf(call, PATH_ARGS);
  const text = path === null ? (argOf(call, SUBJECT_ARGS) ?? call.tool) : baseName(path);
  return truncate(cleanForTitle(firstLine(text)), SUBJECT_MAX) || call.tool;
}

function statusOf(call: Call, input: RowInput): ToolActivity["status"] {
  const result = input.results.get(call.id);
  if (result !== undefined) return result.error ? "error" : "ok";
  return input.pending.has(call.id) ? "running" : "error";
}

function toolRow(call: Call, stamp: { id: string; ts: string }, input: RowInput): ToolActivity {
  const status = statusOf(call, input);
  const [ing, past] = VERBS.get(call.tool) ?? DEFAULT_VERBS;
  const subject = subjectOf(call);
  const title = { running: `${ing} ${subject}...`, ok: `${past} ${subject}`, error: `Failed: ${past.toLowerCase()} ${subject}` }[status];
  return { ...stamp, kind: "tool", tool: call.tool, title, status, hasDetail: false, durationMs: input.results.get(call.id)?.durationMs ?? null };
}

/** A file the call wrote, relative to the chat's folder; null for every other call. */
function writtenFile(call: Call, cwd: string): string | null {
  const path = WRITE_VERBS.get(call.tool) === undefined ? null : argOf(call, PATH_ARGS);
  return path === null ? null : relativeToCwd(path, cwd);
}

function callRow(call: Call, ts: string, input: RowInput): Activity {
  const stamp = { id: `pi-${call.id}`, ts };
  const file = writtenFile(call, input.cwd);
  const verb = WRITE_VERBS.get(call.tool);
  if (file === null || verb === undefined || input.results.get(call.id)?.error !== false) return toolRow(call, stamp, input);
  return { ...stamp, kind: "files", title: `${verb} ${baseName(file)}`, changed: [file] };
}

function pieceRow(piece: Piece, stamp: { id: string; ts: string }, input: RowInput): Activity {
  if (piece.kind === "call") return callRow(piece.call, stamp.ts, input);
  return { ...stamp, kind: piece.kind, text: piece.text };
}

export function activitiesOf(input: RowInput): Activity[] {
  return input.path.flatMap((node) => node.pieces.map((piece, index) => pieceRow(piece, { id: `pi-${node.id}-${index}`, ts: node.ts }, input)));
}
