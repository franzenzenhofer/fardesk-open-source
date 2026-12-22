// Pass 2: turn each tool call into a tool row (or an answered question), then merge runs.
import { z } from "zod";
import type { Activity, ToolActivity } from "../../../contract/schema.js";
import { collect } from "./collect.js";
import type { Item } from "./collect.js";
import type { TranscriptLine } from "./lineTypes.js";
import { mergeRuns } from "./merge.js";
import { planActivity } from "./plans.js";
import type { Row } from "./rowTypes.js";
import { toolTitle } from "./titles.js";
import { detailKind, outputOfCall, ownDurationMs } from "./toolCalls.js";
import type { ToolCall, ToolResult } from "./toolCalls.js";

export const QUESTION_TOOL = "AskUserQuestion";

const questionSchema = z.looseObject({
  question: z.string().min(1),
  options: z.array(z.looseObject({ label: z.string().min(1) })).default([]),
});
const questionInputSchema = z.looseObject({ questions: z.tuple([questionSchema], questionSchema) });

function statusOf(call: ToolCall, running: boolean): ToolActivity["status"] {
  if (call.result === null) return running ? "running" : "error";
  return call.result.isError ? "error" : "ok";
}

function durationOf(call: ToolCall): number | null {
  if (call.result === null) return null;
  const own = ownDurationMs(call.result);
  if (own !== null) return Math.max(0, Math.round(own));
  return Math.max(0, Date.parse(call.result.timestamp) - Date.parse(call.timestamp));
}

/** The tool result of an answered question names the answers by question text (`answers`). */
const questionResultSchema = z.looseObject({ answers: z.record(z.string(), z.unknown()) });
/** As the broker joins the answers from the phone. */
const ANSWER_JOINER = " | ";

/** The chosen answers in the order of the questions, joined as the broker does (ticket 249); null when none is readable. */
function answerOf(questions: readonly { question: string }[], result: ToolResult): string | null {
  const parsed = questionResultSchema.safeParse(result.structured);
  if (!parsed.success) return null;
  const { answers } = parsed.data;
  const chosen = questions.map(({ question }) => answers[question]).filter((answer): answer is string => typeof answer === "string" && answer.trim() !== "");
  return chosen.length === 0 ? null : chosen.join(ANSWER_JOINER);
}

function questionRow(call: ToolCall, result: ToolResult): Row | null {
  const parsed = questionInputSchema.safeParse(call.input);
  if (!parsed.success) return null;
  const [first] = parsed.data.questions;
  const state = result.isError || result.denied ? "expired" : "answered";
  const answer = state === "answered" ? answerOf(parsed.data.questions, result) : null;
  const activity: Activity = {
    kind: "question",
    id: call.id,
    ts: call.timestamp,
    requestId: call.id,
    text: first.question,
    options: first.options.map((option) => option.label),
    state,
    ...(answer === null ? {} : { answer }),
  };
  return { activity, title: "", members: [call], detail: null };
}

function toolRow(call: ToolCall, running: boolean): Row {
  const status = statusOf(call, running);
  const detail = detailKind(call);
  const title = toolTitle(call, {
    status,
    denied: call.result?.denied ?? false,
    output: outputOfCall(call),
  });
  const activity: Activity = {
    kind: "tool",
    id: call.id,
    ts: call.timestamp,
    tool: call.name,
    title,
    status,
    hasDetail: detail !== null,
    durationMs: durationOf(call),
  };
  return { activity, title, members: [call], detail };
}

const textRow = (activity: Activity): Row => ({ activity, title: "", members: [], detail: null });

// An unanswered question yields no row: the live pending card comes from the permission broker.
function resolve(item: Item, lastMoveSeq: number): Row[] {
  if (item.type === "activity") return [textRow(item.activity)];
  const { call } = item;
  if (call.name === QUESTION_TOOL) return call.result === null ? [] : [questionRow(call, call.result) ?? toolRow(call, false)];
  const plan = planActivity(call);
  const row = toolRow(call, lastMoveSeq < call.seq);
  return plan === null ? [row] : [row, textRow(plan)];
}

export function buildRows(lines: readonly TranscriptLine[], cwd: string): Row[] {
  const { items, lastMoveSeq } = collect(lines);
  return mergeRuns(items.flatMap((item) => resolve(item, lastMoveSeq)), cwd);
}
