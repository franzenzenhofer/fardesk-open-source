// An open question of a chat (a permission, a plan, a question, a Claude Code dialog) as the Coordinator reads it.
import type { Activity } from "../contract/schema.js";
import type { PendingRequest } from "./types.js";

/** How far back in a chat's feed an open request can be. */
export const PENDING_SCAN_ROWS = 100;

export function openRequest(machine: string, session: { id: string; title: string }, activity: Activity): PendingRequest | null {
  if (!("state" in activity) || activity.state !== "pending") return null;
  const base = { machine, sessionId: session.id, title: session.title, requestId: activity.requestId };
  switch (activity.kind) {
    case "permission":
      return activity.plan === undefined
        ? { ...base, kind: "permission", what: `${activity.title}: ${activity.summary}`, options: ["allow", "deny", "allow_always"] }
        : { ...base, kind: "permission", what: `${activity.title}\n${activity.plan}`, options: [...(activity.planChoices ?? [])], plan: activity.plan };
    case "question":
      return { ...base, kind: "question", what: activity.text, options: activity.options, ...(activity.questions === undefined ? {} : { questions: activity.questions }) };
    case "dialog":
      return { ...base, kind: "dialog", what: `${activity.dialogKind}: ${JSON.stringify(activity.payload)}`, options: activity.choices };
  }
}

export const openRequests = (machine: string, session: { id: string; title: string }, rows: readonly Activity[]): PendingRequest[] =>
  rows.flatMap((activity) => openRequest(machine, session, activity) ?? []);
