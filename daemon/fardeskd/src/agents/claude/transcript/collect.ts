// Pass 1 over the main-chain lines: plain rows (user, assistant, system) in order, plus every
// tool call joined with its result. Tool rows are resolved later, once it is known how the
// conversation went on after each call.
import type { Activity } from "../../../contract/schema.js";
import { COMPACT_SUBTYPE, isConversationLine } from "./lineTypes.js";
import type { AssistantLine, SystemLine, TranscriptLine, UserLine } from "./lineTypes.js";
import { resultFromBlock } from "./toolCalls.js";
import type { ToolCall } from "./toolCalls.js";
import { truncate, firstLine } from "../../../feed/text.js";
import { userRowOf } from "./userText.js";

export const ERROR_TEXT_MAX = 200;
export const COMPACTED_TEXT = "Conversation compacted";
export const API_ERROR_SUBTYPE = "api_error";
export const API_ERROR_FALLBACK = "API error";

export type Item = { type: "activity"; activity: Activity } | { type: "call"; call: ToolCall };
/** settled: every tool call has its result and no queued prompt waits for its real line, so later lines cannot change these items. */
export type Collected = { items: Item[]; lastMoveSeq: number; settled: boolean };

/**
 * How long a queued prompt can wait for the real user line of the same delivery: a queued_command attachment is
 * written when the prompt is absorbed mid-turn, the user line can follow only at the end of that turn. A line of
 * the same text later than this is a new prompt, and an entry older than this no longer holds a cut back.
 */
export const QUEUED_MATCH_WINDOW_MS = 10 * 60_000;

type QueuedPrompt = { text: string; atMs: number };
type State = { items: Item[]; calls: Map<string, ToolCall>; queued: QueuedPrompt[]; latestMs: number; seq: number; lastMoveSeq: number };

function tick(state: State): number {
  state.seq += 1;
  return state.seq;
}

// A later assistant message or a later real prompt proves that a tool without a result is not "running" any more.
// A tool_result of a sibling call and a prompt queued mid-turn prove nothing: the tool can still be at work.
function pushActivity(state: State, activity: Activity): void {
  pushNonMoving(state, activity);
  state.lastMoveSeq = tick(state);
}

function pushNonMoving(state: State, activity: Activity): void {
  state.items.push({ type: "activity", activity });
}

function systemText(line: SystemLine): string | null {
  if (line.subtype === COMPACT_SUBTYPE) return COMPACTED_TEXT;
  if (line.subtype !== API_ERROR_SUBTYPE) return null;
  return truncate(firstLine(line.errorMessage ?? API_ERROR_FALLBACK), ERROR_TEXT_MAX);
}

const isFresh = (queued: QueuedPrompt, nowMs: number): boolean => nowMs - queued.atMs <= QUEUED_MATCH_WINDOW_MS;

// A prompt absorbed mid-turn is shown from its queued_command attachment; if Claude Code later also
// writes a real user line with the same text, that line is the same delivery and must not show twice.
// One queued prompt matches one real line, and only while it is fresh.
function consumesQueued(state: State, text: string, nowMs: number): boolean {
  const index = state.queued.findIndex((queued) => queued.text === text && isFresh(queued, nowMs));
  if (index === -1) return false;
  state.queued.splice(index, 1);
  return true;
}

function addUser(state: State, line: UserLine): void {
  for (const block of line.blocks) {
    if (block.type !== "tool_result") continue;
    const call = state.calls.get(block.toolUseId);
    if (call !== undefined) call.result = resultFromBlock(line, block);
  }
  const row = userRowOf(line);
  if (row === null) return;
  const activity: Activity = { kind: row.kind, id: line.uuid, ts: line.timestamp, text: row.text };
  if (line.queuedPrompt) {
    state.queued.push({ text: row.text, atMs: Date.parse(line.timestamp) });
    pushNonMoving(state, activity);
    return;
  }
  if (!consumesQueued(state, row.text, Date.parse(line.timestamp))) pushActivity(state, activity);
}

function addAssistant(state: State, line: AssistantLine): void {
  line.blocks.forEach((block, index) => {
    const id = index === 0 ? line.uuid : `${line.uuid}#${index}`;
    if (block.type === "tool_use") {
      const call: ToolCall = {
        id: block.id,
        name: block.name,
        input: block.input,
        timestamp: line.timestamp,
        seq: tick(state),
        result: null,
      };
      state.calls.set(call.id, call);
      state.items.push({ type: "call", call });
    }
    if (block.type === "text" && block.text.trim() !== "") {
      pushActivity(state, { kind: "assistant", id, ts: line.timestamp, text: block.text.trim() });
    }
  });
}

function addSystem(state: State, line: SystemLine): void {
  const text = systemText(line);
  if (text !== null) pushActivity(state, { kind: "system", id: line.uuid, ts: line.timestamp, text });
}

function addLine(state: State, line: TranscriptLine): void {
  if (!isConversationLine(line) || line.isSidechain) return;
  state.latestMs = Math.max(state.latestMs, Date.parse(line.timestamp));
  if (line.type === "user") addUser(state, line);
  else if (line.type === "assistant") addAssistant(state, line);
  else addSystem(state, line);
}

export function collect(lines: readonly TranscriptLine[]): Collected {
  const state: State = { items: [], calls: new Map(), queued: [], latestMs: 0, seq: 0, lastMoveSeq: 0 };
  for (const line of lines) addLine(state, line);
  const queuedOpen = state.queued.some((queued) => isFresh(queued, state.latestMs));
  const settled = !queuedOpen && [...state.calls.values()].every((call) => call.result !== null);
  return { items: state.items, lastMoveSeq: state.lastMoveSeq, settled };
}
