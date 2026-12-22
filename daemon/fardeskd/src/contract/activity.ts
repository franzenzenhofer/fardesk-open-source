// The rows of a chat's feed and the detail of one row. Re-exported by contract/schema.ts.
import { z } from "zod";
import { heldOutcomeSchema } from "./heldOutcome.js";
import { pictureFactsSchema } from "./picture.js";
import { dialogStateSchema, isoTimestamp, permissionStateSchema, planChoiceSchema, questionStateSchema, toolStatusSchema } from "./states.js";

const activityBase = { id: z.string().min(1), ts: isoTimestamp };

export const userActivitySchema = z.object({ ...activityBase, kind: z.literal("user"), text: z.string(), pictures: z.array(pictureFactsSchema).min(1).optional() });
export const assistantActivitySchema = z.object({
  ...activityBase,
  kind: z.literal("assistant"),
  text: z.string(),
  /**
   * Absent on what Claude itself said. "plan": a plan Claude wrote for the user to read; "session": a message another
   * session sent into this chat; "command": what a command the user ran with "!" in the terminal printed. The text of
   * the first two names it in its first line, for an app that does not know the field.
   */
  origin: z.enum(["plan", "session", "command"]).optional(),
});
export const toolActivitySchema = z.object({
  ...activityBase,
  kind: z.literal("tool"),
  tool: z.string().min(1),
  title: z.string().min(1),
  status: toolStatusSchema,
  hasDetail: z.boolean(),
  durationMs: z.number().int().nonnegative().nullable(),
});
export const filesActivitySchema = z.object({
  ...activityBase,
  kind: z.literal("files"),
  title: z.string().min(1),
  changed: z.array(z.string().min(1)).min(1),
});
/** One question of an AskUserQuestion request. `multiSelect`: several options may be chosen (answered as their labels joined with ", "). */
/** What Claude Code shows next to an option: `description` explains it, `preview` is the thing being decided (an email, a code snippet, a mock-up; markdown, drawn in a monospace box). */
export const questionOptionSchema = z.object({ label: z.string().min(1), description: z.string().min(1).optional(), preview: z.string().min(1).optional() });
export const questionPartSchema = z.object({
  text: z.string().min(1),
  options: z.array(z.string().min(1)),
  multiSelect: z.boolean(),
  /** The short tag Claude Code shows above the question. */
  header: z.string().min(1).optional(),
  /** The options again, each with its description and preview, in the order of `options`. Absent from a daemon before 4.5.0. */
  optionDetails: z.array(questionOptionSchema).optional(),
});
export const questionActivitySchema = z.object({
  ...activityBase,
  kind: z.literal("question"),
  requestId: z.string().min(1),
  /** The first question and its options: all an app before 4.5.0 shows. */
  text: z.string().min(1),
  options: z.array(z.string().min(1)),
  /** Every question of the request, the first one included. Absent from a daemon before 4.5.0. */
  questions: z.array(questionPartSchema).min(1).optional(),
  state: questionStateSchema,
  /** Only with state "terminal": answering an option from the phone types the matching keys into the terminal dialog. */
  typable: z.boolean().optional(),
  /**
   * Only with state "answered": the answers in order joined with " | ", or "Chat about this" when the user chose to talk
   * first. On a request row when the answer came from the phone; on a transcript row (ticket 249) when the tool result names it.
   */
  answer: z.string().min(1).optional(),
  /** Ticket 249: on a request row (id "req-..."), the tool call it was asked for, once known; the transcript row of that call has this id. */
  toolUseId: z.string().min(1).optional(),
});
/**
 * A blocking dialog of Claude Code, passed through as it sent it (`dialogKind`, opaque `payload`). The daemon computes
 * nothing from it: Claude Code decides when a dialog shows. `choices` are the answers valid for this dialog.
 * The state is "pending" until answered ("answered") or withdrawn ("expired").
 */
export const dialogActivitySchema = z.object({
  ...activityBase,
  kind: z.literal("dialog"),
  requestId: z.string().min(1),
  dialogKind: z.string().min(1),
  payload: z.record(z.string(), z.unknown()),
  choices: z.array(z.string().min(1)),
  state: dialogStateSchema,
  /** Only on the daemon's own cold question (feature "message-outcome"): the app's messages it holds back, in order. */
  messages: z.array(heldOutcomeSchema).optional(),
});
export const permissionActivitySchema = z.object({
  ...activityBase,
  kind: z.literal("permission"),
  requestId: z.string().min(1),
  tool: z.string().min(1),
  title: z.string().min(1),
  summary: z.string(),
  cwd: z.string().min(1),
  destructive: z.boolean(),
  state: permissionStateSchema,
  /** Only with state "terminal": Allow or Deny from the phone types the matching key into the terminal dialog. */
  typable: z.boolean().optional(),
  /** Only for a plan request (tool ExitPlanMode): the whole plan as Markdown, never cut. `title` is "Ready to code?", `summary` its first line. */
  plan: z.string().optional(),
  /**
   * Only with `plan`: the decisions this plan request takes, in display order. Older apps ignore it and show Allow and Deny.
   * With state "terminal" and `typable` (feature `plan-at-terminal`): the choices the dialog at the computer shows, in its order.
   */
  planChoices: z.array(planChoiceSchema).optional(),
  /** Ticket 249: on a request row (id "req-..."), the tool call it was asked for, once known; the transcript row of that call has this id. */
  toolUseId: z.string().min(1).optional(),
});
export const systemActivitySchema = z.object({ ...activityBase, kind: z.literal("system"), text: z.string() });

export const activitySchema = z.discriminatedUnion("kind", [
  userActivitySchema, assistantActivitySchema, toolActivitySchema, filesActivitySchema,
  questionActivitySchema, dialogActivitySchema, permissionActivitySchema, systemActivitySchema,
]);

export const activityPageSchema = z.object({
  items: z.array(activitySchema),
  nextBefore: z.string().min(1).nullable(),
});

export const detailLineSchema = z.object({
  number: z.number().int().positive().nullable(),
  sign: z.enum([" ", "+", "-"]),
  text: z.string(),
});

export const detailSectionSchema = z.object({
  title: z.string().min(1),
  subtitle: z.string(),
  added: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  lines: z.array(detailLineSchema),
});

export const activityDetailSchema = z.object({
  activityId: z.string().min(1),
  kind: z.enum(["diff", "output"]),
  truncated: z.boolean(),
  sections: z.array(detailSectionSchema),
});
