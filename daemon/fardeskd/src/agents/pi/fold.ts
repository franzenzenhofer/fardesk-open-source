// Folds the lines of one pi session file (JSON lines, append only, a tree: version 3) into the feed and the facts of
// the chat. A record names its parent, so the chat is the path from the newest record back to the root, not every line.
// Tolerant: a line that is not JSON, an unknown record type or a missing field is skipped.
import type { Activity } from "../../contract/schema.js";
import { asRec, asStr, isoOrNull, parseLine } from "./json.js";
import type { Rec } from "./json.js";
import { messageFacts, noticePieces } from "./pieces.js";
import type { Piece, Role } from "./pieces.js";
import { activitiesOf } from "./rows.js";
import type { PathNode, ToolResult } from "./rows.js";

export type PiFacts = {
  id: string;
  cwd: string;
  startedAt: string;
  /** The newest name set with `/name`, `--name` or `set_session_name`. */
  name: string | null;
  model: string | null;
  /** The last turn has not ended: the newest message is a user message, a tool result or an assistant message that wants tools. */
  turnOpen: boolean;
  /** The time of the newest record. */
  updatedAt: string;
  firstUserText: string | null;
  lastAssistantText: string | null;
};

export type PiFold = {
  /** Folds the new complete lines in. */
  apply(rawLines: readonly string[]): void;
  activities(): readonly Activity[];
  /** null until the header line was read, and for a file of a version this reader does not know. */
  facts(): PiFacts | null;
  /** The file is of a session format version this reader does not know. */
  unsupported(): boolean;
};

const SUPPORTED_VERSION = 3;
const EPOCH = new Date(0).toISOString();
/** Records that carry no part of the conversation: they never become the newest record. */
const SIDE_RECORDS: ReadonlySet<string> = new Set(["session_info", "context_edit", "usage", "label"]);

type Node = { parent: string | null; ts: string; pieces: readonly Piece[]; role: Role; stop: string | null };
type Header = { id: string; cwd: string; startedAt: string };
type Derived = { rows: Activity[]; facts: PiFacts };
/** A record on the active branch, with what the turn rule needs. */
type PathItem = PathNode & { role: Role; stop: string | null };

type State = {
  header: Header | null;
  unsupported: boolean;
  nodes: Map<string, Node>;
  results: Map<string, ToolResult>;
  leaf: string | null;
  name: string | null;
  model: string | null;
  lastTs: string;
  derived: Derived | null;
};

const newState = (): State => ({ header: null, unsupported: false, nodes: new Map(), results: new Map(), leaf: null, name: null, model: null, lastTs: EPOCH, derived: null });

const isoOf = (value: unknown, fallback: string): string => isoOrNull(value) ?? fallback;

function readHeader(state: State, record: Rec): void {
  state.unsupported = record["version"] !== SUPPORTED_VERSION;
  const id = asStr(record["id"]);
  const cwd = asStr(record["cwd"]);
  if (state.unsupported || id === null || cwd === null) return;
  const startedAt = isoOf(record["timestamp"], EPOCH);
  state.header = { id, cwd, startedAt };
  state.lastTs = startedAt;
}

function recordNode(state: State, type: string, record: Rec): Node {
  const parent = asStr(record["parentId"]);
  const ts = isoOf(record["timestamp"], state.lastTs);
  const message = type === "message" ? asRec(record["message"]) : null;
  if (message === null) return { parent, ts, pieces: noticePieces(type, record), role: "other", stop: null };
  const facts = messageFacts(message);
  if (facts.result !== null) state.results.set(facts.result.callId, { error: facts.result.error, durationMs: facts.result.durationMs });
  return { parent, ts, pieces: facts.pieces, role: facts.role, stop: facts.stopReason };
}

function foldRecord(state: State, type: string, record: Rec): void {
  const id = asStr(record["id"]);
  if (id === null) return;
  const node = recordNode(state, type, record);
  state.nodes.set(id, node);
  state.lastTs = node.ts;
  if (type === "model_change") state.model = asStr(record["modelId"]) ?? state.model;
  if (type === "session_info") state.name = (asStr(record["name"]) ?? "").trim() || state.name;
  if (!SIDE_RECORDS.has(type)) state.leaf = id;
}

function foldLine(state: State, raw: string): void {
  const record = parseLine(raw);
  const type = asStr(record?.["type"]);
  if (record === null || type === null) return;
  if (type === "session") readHeader(state, record);
  else if (state.header !== null) foldRecord(state, type, record);
  state.derived = null;
}

/** The records from the root to the newest one; a missing parent or a loop ends the walk. */
function pathOf(state: State): PathItem[] {
  const path: PathItem[] = [];
  const seen = new Set<string>();
  for (let id = state.leaf; id !== null && !seen.has(id); id = state.nodes.get(id)?.parent ?? null) {
    const node = state.nodes.get(id);
    if (node === undefined) break;
    seen.add(id);
    path.push({ id, ts: node.ts, pieces: node.pieces, role: node.role, stop: node.stop });
  }
  return path.toReversed();
}

/** The newest message decides whether the turn is open; the calls of an assistant message that wants tools may still get results. */
function turnOf(path: readonly PathItem[]): { open: boolean; pending: Set<string> } {
  const last = path.findLast((node) => node.role !== "other");
  if (last === undefined) return { open: false, pending: new Set() };
  const open = last.role !== "assistant" || last.stop === "toolUse";
  const assistant = path.findLast((node) => node.role === "assistant");
  const calls = assistant?.pieces.flatMap((piece) => (piece.kind === "call" ? [piece.call.id] : [])) ?? [];
  return { open, pending: new Set(open ? calls : []) };
}

function derive(state: State, header: Header): Derived {
  const path = pathOf(state);
  const turn = turnOf(path);
  const rows = activitiesOf({ path, results: state.results, pending: turn.pending, cwd: header.cwd });
  const facts: PiFacts = {
    ...header,
    name: state.name,
    model: state.model,
    turnOpen: turn.open,
    updatedAt: state.lastTs,
    firstUserText: rows.find((row) => row.kind === "user")?.text ?? null,
    lastAssistantText: rows.findLast((row) => row.kind === "assistant")?.text ?? null,
  };
  return { rows, facts };
}

function derived(state: State): Derived | null {
  if (state.header === null) return null;
  state.derived ??= derive(state, state.header);
  return state.derived;
}

export function createPiFold(): PiFold {
  const state = newState();
  return {
    apply(rawLines): void {
      for (const raw of rawLines) if (!state.unsupported) foldLine(state, raw);
    },
    activities: () => derived(state)?.rows ?? [],
    facts: () => derived(state)?.facts ?? null,
    unsupported: () => state.unsupported,
  };
}
