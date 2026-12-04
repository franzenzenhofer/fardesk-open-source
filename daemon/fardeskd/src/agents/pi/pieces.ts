// What one record of a pi session file contributes to the feed, before it is known how the tool calls ended: the text
// of a message, a tool call, a notice. Tool results arrive in later records and are joined in `rows.ts`.
import { asList, asRec, asStr, textOfContent } from "./json.js";
import type { Rec } from "./json.js";

export type Call = { id: string; tool: string; args: Rec };

export type Piece =
  | { kind: "user" | "assistant" | "system"; text: string }
  | { kind: "call"; call: Call };

export type Role = "user" | "assistant" | "toolResult" | "other";

export type MessageFacts = { role: Role; stopReason: string | null; pieces: Piece[]; result: { callId: string; error: boolean; durationMs: number | null } | null };

const ERROR_TEXT_MAX = 200;

function callOf(block: Rec): Call | null {
  const id = asStr(block["id"]);
  const tool = asStr(block["name"]);
  return id === null || tool === null ? null : { id, tool, args: asRec(block["arguments"]) ?? {} };
}

function assistantPieces(message: Rec): Piece[] {
  const pieces: Piece[] = [];
  for (const raw of asList(message["content"])) {
    const block = asRec(raw) ?? {};
    const text = asStr(block["text"]) ?? "";
    if (block["type"] === "text" && text !== "") pieces.push({ kind: "assistant", text });
    const call = block["type"] === "toolCall" ? callOf(block) : null;
    if (call !== null) pieces.push({ kind: "call", call });
  }
  const stop = asStr(message["stopReason"]);
  if (stop === "aborted") pieces.push({ kind: "system", text: "Interrupted" });
  if (stop === "error") pieces.push({ kind: "system", text: `Error: ${(asStr(message["errorMessage"]) ?? "the model call failed").slice(0, ERROR_TEXT_MAX)}` });
  return pieces;
}

function resultOf(message: Rec): MessageFacts["result"] {
  const callId = asStr(message["toolCallId"]);
  const duration = message["durationMs"];
  return callId === null ? null : { callId, error: message["isError"] === true, durationMs: typeof duration === "number" ? Math.round(duration) : null };
}

/** The facts of a `message` record. The leading `system` message (pi's own prompt) and unknown roles contribute nothing. */
export function messageFacts(message: Rec): MessageFacts {
  const role = asStr(message["role"]);
  if (role === "assistant") return { role, stopReason: asStr(message["stopReason"]), pieces: assistantPieces(message), result: null };
  if (role === "toolResult") return { role, stopReason: null, pieces: [], result: resultOf(message) };
  const text = role === "user" ? textOfContent(message["content"]) : "";
  return { role: role === "user" ? role : "other", stopReason: null, pieces: text === "" ? [] : [{ kind: "user", text }], result: null };
}

/** Notices for the records that are not messages: a compaction, a branch summary, a line an extension wants shown. */
export function noticePieces(type: string, entry: Rec): Piece[] {
  if (type === "compaction") return [{ kind: "system", text: "Conversation compacted" }];
  if (type === "branch_summary") return [{ kind: "system", text: "Branch summary" }];
  const shown = type === "custom_message" && entry["display"] === true ? textOfContent(entry["content"]) : "";
  return shown === "" ? [] : [{ kind: "system", text: shown }];
}
