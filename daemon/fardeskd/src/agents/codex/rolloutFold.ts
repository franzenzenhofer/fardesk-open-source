// Folds the lines of one Codex rollout file (JSON lines, append only) into the feed and the facts of the session.
// Tolerant: a line that is not JSON, an unknown record type or a missing field is skipped; old files (before
// `item_completed` existed) give their messages from the raw `response_item` records instead.
import type { Activity } from "../../contract/schema.js";
import { asRec, asStr, isoOrNull, itemActivity, parseJsonLine, textOfContent } from "./rolloutItems.js";
import type { Rec, Stamp } from "./rolloutItems.js";

export type RolloutFacts = {
  id: string | null;
  cwd: string | null;
  model: string | null;
  startedAt: string | null;
  /** The time of the newest record. */
  updatedAt: string | null;
  /** A turn was started and neither completed nor aborted. */
  turnOpen: boolean;
  /** The text of the newest assistant message. */
  lastAssistantText: string | null;
};

export type RolloutFold = {
  /** Folds the new complete lines in. */
  apply(rawLines: readonly string[]): void;
  activities(): readonly Activity[];
  facts(): RolloutFacts;
};

/** Texts Codex puts into the `user` role that the person never typed. */
const INJECTED_PREFIXES: readonly string[] = ["<environment_context>", "<user_instructions>", "<INSTRUCTIONS>", "<user_shell_command>", "<turn_aborted>", "<permissions"];
/** The heading Codex puts above the instruction file of a project ("# <file>.md instructions for <folder>"). */
const INJECTED_HEADING = /^# \S+\.md instructions/;
const EPOCH = new Date(0).toISOString();

type State = {
  facts: RolloutFacts;
  openTurns: Set<string>;
  /** Rows from `item_completed` records, and rows from raw messages: the second only serves files without the first. */
  items: Activity[];
  legacy: Activity[];
  sawItems: boolean;
  seq: number;
};

const newState = (): State => ({
  facts: { id: null, cwd: null, model: null, startedAt: null, updatedAt: null, turnOpen: false, lastAssistantText: null },
  openTurns: new Set(),
  items: [],
  legacy: [],
  sawItems: false,
  seq: 0,
});

const isoOf = (value: unknown, fallback: string | null): string | null => isoOrNull(value) ?? fallback;

function foldMeta(state: State, payload: Rec): void {
  state.facts.id = asStr(payload["id"]) ?? state.facts.id;
  state.facts.cwd = asStr(payload["cwd"]) ?? state.facts.cwd;
  state.facts.startedAt = isoOf(payload["timestamp"], state.facts.startedAt);
}

function foldContext(state: State, payload: Rec): void {
  state.facts.cwd = asStr(payload["cwd"]) ?? state.facts.cwd;
  state.facts.model = asStr(payload["model"]) ?? state.facts.model;
}

function foldTurn(state: State, kind: string, payload: Rec): void {
  const turn = asStr(payload["turn_id"]) ?? "";
  if (kind === "task_started") state.openTurns.add(turn);
  else state.openTurns.delete(turn);
  state.facts.turnOpen = state.openTurns.size > 0;
}

function foldItem(state: State, payload: Rec, stamp: Stamp): void {
  state.sawItems = true;
  const row = itemActivity(asRec(payload["item"]) ?? {}, stamp, state.facts.cwd);
  if (row === null) return;
  state.items.push(row);
  if (row.kind === "assistant") state.facts.lastAssistantText = row.text;
}

function foldEvent(state: State, payload: Rec, stamp: Stamp): void {
  const kind = asStr(payload["type"]);
  if (kind === "task_started" || kind === "task_complete" || kind === "turn_aborted") foldTurn(state, kind, payload);
  if (kind === "item_completed") foldItem(state, payload, stamp);
}

const isInjected = (text: string): boolean => INJECTED_HEADING.test(text) || INJECTED_PREFIXES.some((prefix) => text.startsWith(prefix));

/** A raw message of an old file: what the person typed, or what the assistant answered. */
function foldMessage(state: State, payload: Rec, stamp: Stamp): void {
  const role = asStr(payload["role"]);
  if (role !== "user" && role !== "assistant") return;
  const text = textOfContent(payload["content"]);
  if (text === "" || (role === "user" && isInjected(text))) return;
  state.legacy.push({ ...stamp, kind: role, text });
  if (role === "assistant" && !state.sawItems) state.facts.lastAssistantText = text;
}

function foldRecord(state: State, record: Rec, ts: string): void {
  const payload = asRec(record["payload"]) ?? {};
  const stamp = { id: `codex-${state.seq}`, ts };
  switch (asStr(record["type"])) {
    case "session_meta":
      foldMeta(state, payload);
      return;
    case "turn_context":
      foldContext(state, payload);
      return;
    case "event_msg":
      foldEvent(state, payload, stamp);
      return;
    case "response_item":
      if (asStr(payload["type"]) === "message") foldMessage(state, payload, stamp);
      return;
    default:
  }
}

function foldLine(state: State, raw: string): void {
  const record = parseJsonLine(raw);
  if (record === null) return;
  state.seq += 1;
  const ts = isoOf(record["timestamp"], state.facts.updatedAt) ?? EPOCH;
  state.facts.updatedAt = ts;
  foldRecord(state, record, ts);
}

export function createRolloutFold(): RolloutFold {
  const state = newState();
  return {
    apply(rawLines): void {
      for (const raw of rawLines) foldLine(state, raw);
    },
    activities: () => (state.sawItems ? state.items : state.legacy),
    facts: () => state.facts,
  };
}
