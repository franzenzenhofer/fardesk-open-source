// The plans Claude writes for the user to read: the app folds tool calls into one teaser line that opens nothing, so a
// plan that only lives in a tool call would never be seen on the phone. It becomes a message of its own.
import type { Activity } from "../../../contract/schema.js";
import type { ToolCall } from "./toolCalls.js";
import { field } from "./toolCalls.js";

export const EXIT_PLAN_TOOL = "ExitPlanMode";
/** The plan sidebar of Claude Code asks for the plan in this file (plans/<session>-drafts/plan-for-review.md): no ExitPlanMode call follows. */
const PLAN_DRAFT_PATH = /\/plans\/[^/]+-drafts\/[^/]+\.md$/;
const PLAN_ID_SUFFIX = "#plan";

export const PLAN_HEADINGS = { draft: "Plan", revised: "Plan, revised", approved: "Plan, approved", declined: "Plan, not approved" } as const;
type PlanText = { heading: string; plan: string };

export function isPlanDraft(call: Pick<ToolCall, "name" | "input">): boolean {
  return ["Write", "Edit"].includes(call.name) && PLAN_DRAFT_PATH.test(field(call.input, "file_path"));
}

/** The whole file after an Edit: Claude Code records the text before it, not after it. */
function editedText(call: ToolCall): string {
  const structured = call.result?.structured;
  const original = typeof structured === "object" && structured !== null ? field(structured as Record<string, unknown>, "originalFile") : "";
  const [before, after] = [field(call.input, "old_string"), field(call.input, "new_string")];
  if (original === "" || before === "") return "";
  return call.input["replace_all"] === true ? original.replaceAll(before, () => after) : original.replace(before, () => after);
}

function planOf(call: ToolCall): PlanText | null {
  const { result } = call;
  if (result === null) return null;
  const refused = result.isError || result.denied;
  if (call.name === EXIT_PLAN_TOOL) {
    return { heading: refused ? PLAN_HEADINGS.declined : PLAN_HEADINGS.approved, plan: field(call.input, "plan") };
  }
  if (refused || !isPlanDraft(call)) return null;
  if (call.name === "Edit") return { heading: PLAN_HEADINGS.revised, plan: editedText(call) };
  return { heading: PLAN_HEADINGS.draft, plan: field(call.input, "content") };
}

/** The plan of a finished call as a message, whole; null when the call carries none. Its id stays the call's, with a suffix. */
export function planActivity(call: ToolCall): Activity | null {
  const found = planOf(call);
  if (found === null || found.plan.trim() === "") return null;
  const text = `**${found.heading}**\n\n${found.plan.trim()}`;
  return { kind: "assistant", id: `${call.id}${PLAN_ID_SUFFIX}`, ts: call.timestamp, text, origin: "plan" };
}
