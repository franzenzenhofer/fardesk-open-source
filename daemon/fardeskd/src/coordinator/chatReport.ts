// Everything about one chat in one answer: its facts, what it waits for, its last steps and its last messages.
import type { Activity, SessionSummary } from "../contract/schema.js";
import { activityLine } from "./lines.js";
import { openRequests } from "./openRequest.js";
import { spokenRows } from "./spoken.js";

const LAST_STEPS = 8;
const TALK = { maxChars: 1_500, totalChars: 6_000, answers: "Chat" };

function taskWords({ tasks }: SessionSummary): string[] {
  if (tasks === undefined) return [];
  const now = tasks.find(({ status }) => status === "in_progress");
  const done = tasks.filter(({ status }) => status === "completed").length;
  return [`Its tasks: ${String(done)} of ${String(tasks.length)} done${now === undefined ? "" : `, now: ${now.activeForm ?? now.subject}`}.`];
}

const factWords = (session: SessionSummary): string =>
  [`model ${session.model ?? "unknown"}`, `started ${session.startedAt}`, `last change ${session.updatedAt}`, ...(session.stalledSince === undefined ? [] : [`has not moved since ${session.stalledSince}`]),
    ...(session.endedWhile === undefined ? [] : [`its process went away while it was ${session.endedWhile}`]), `allows: ${(session.capabilities ?? []).join(", ")}`].join("; ");

const section = (title: string, lines: readonly string[]): string[] => (lines.length === 0 ? [] : [title, ...lines]);

/** `head`: the chat's line of the overview. */
export function chatReport(head: string, chat: { machine: string; session: SessionSummary }, rows: readonly Activity[]): string {
  const { machine, session } = chat;
  const steps = rows.filter(({ kind }) => kind === "tool" || kind === "files").slice(-LAST_STEPS).map(activityLine);
  const waits = openRequests(machine, session, rows).map(({ kind, requestId, what, options }) => `${kind} ${requestId}: ${what} (answers: ${options.join(" | ")})`);
  return [head, factWords(session), ...taskWords(session), ...section("It waits for:", waits), ...section("Last steps:", steps), ...section("Last messages, oldest first:", spokenRows(rows, TALK))].join("\n");
}
