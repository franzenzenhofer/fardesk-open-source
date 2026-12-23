// What an app asks of a chat, the Coordinator or the machine, and the small answers that belong to it.
// Re-exported by contract/schema.ts.
import { z } from "zod";
import { agentSchema } from "./agent.js";
import { emojiPairSchema } from "./emoji.js";
import { NAME_MAX_LENGTH, labelColorSchema, labelWriterSchema } from "./label.js";
import { notificationTypeSchema } from "./notificationType.js";
import { apnsEnvironmentSchema, ghosttyAutomationSchema, isoTimestamp, permissionDecisionSchema, permissionModeSchema, sessionStatusSchema } from "./states.js";

/**
 * The coordinator's chat, or null before its first message. `status` (feature `coordinator-status`, optional to read): that
 * chat's status; absent without a chat or from an older daemon. With feature "coordinator-chat" it is always the same id,
 * which takes messages also before the first one, and never "ended". An older daemon names the session it runs in now.
 */
export const coordinatorStateSchema = z.object({ sessionId: z.string().min(1).nullable(), status: sessionStatusSchema.optional() });
/** What the Coordinator keeps in mind (feature "coordinator-chat"), oldest first: short lines the owner can delete one by one. */
export const coordinatorMemorySchema = z.object({ notes: z.array(z.object({ id: z.string().min(1), text: z.string().min(1), at: isoTimestamp })) });

/** `attachments`: ids from `POST /v1/sessions/:id/attachments` on that same session; their paths are appended to the text. `clientMessageId`: kept by the app on a resend; the daemon delivers a repeated id once and answers the repeat like the first time. */
export const messageRequestSchema = z.object({ text: z.string().min(1), attachments: z.array(z.string().min(1)).optional(), clientMessageId: z.string().min(1).max(100).optional() });
export const ghosttyProbeResultSchema = z.object({ ghosttyAutomation: ghosttyAutomationSchema });
/** `closeTab: true` also closes the terminal pane or tab the session runs in. The whole body may be left out (= false). */
export const killRequestSchema = z.object({ closeTab: z.boolean() });
export const closedTargetSchema = z.enum(["pane", "tab", "none"]);
export const killResultSchema = z.object({ ok: z.literal(true), closed: closedTargetSchema });
export const attachmentResultSchema = z.object({
  attachmentId: z.string().min(1),
  path: z.string().min(1),
  mediaType: z.string().min(1),
  bytes: z.number().int().nonnegative(),
});
/** Pause every push of this machine until a time. `minutes: 0` resumes at once. */
export const notificationPauseRequestSchema = z.object({ minutes: z.number().int().min(0).max(10_080) });
export const notificationStateSchema = z.object({ pausedUntil: isoTimestamp.nullable() });
/** A session the user removed from the list (stopped sessions only); it comes back by itself when it runs again. */
export const hiddenSessionSchema = z.object({ id: z.string().min(1), title: z.string().min(1), cwd: z.string().min(1), updatedAt: isoTimestamp });
export const hiddenSessionListSchema = z.object({ sessions: z.array(hiddenSessionSchema) });
export const permissionRequestSchema = z.object({
  decision: permissionDecisionSchema,
  /** What Claude should change in the plan: required for `revise`, ignored by every other decision. */
  message: z.string().min(1).optional(),
});
/**
 * `option` answers the first question and may be any non-empty text (an option label or the user's own words).
 * `answers`: one answer per question of the request, in order (then `option` is its first entry); a multi-select answer is
 * option labels and/or one own text joined with ", ". `notes`: one entry per question in order, a text or null; absent = no notes.
 */
export const answerRequestSchema = z.object({
  option: z.string().min(1),
  answers: z.array(z.string().min(1)).min(1).optional(),
  notes: z.array(z.string().nullable()).min(1).optional(),
});
/** "Chat about this": the user does not answer the question but wants to talk first; `message` is what they say. */
export const chatRequestSchema = z.object({ message: z.string().min(1).optional() });
export const dialogAnswerRequestSchema = z.object({ answer: z.string().min(1) }); // one of the dialog activity's `choices`
export const setModelRequestSchema = z.object({ model: z.string().min(1).nullable() }); // one of Machine.models or null (default model); required, a missing key is a mistake, not a reset
export const muteRequestSchema = z.object({ muted: z.boolean() });
/** A patch: only the keys present change. An empty name (after trim) clears the custom name. */
export const labelRequestSchema = z.object({
  name: z.string().trim().max(NAME_MAX_LENGTH).nullable().optional(),
  color: labelColorSchema.nullable().optional(),
  pinned: z.boolean().optional(),
  emoji: emojiPairSchema.nullable().optional(), // null clears; refused over the user's own picture unless auto-on-request
  /** Who writes the name or the emoji pair; absent = the user. */
  by: labelWriterSchema.optional(),
});
export const newSessionRequestSchema = z.object({
  cwd: z.string().min(1),
  /** Feature "start-empty" (Claude only): no `prompt` = the chat starts and waits for its first message; `sessionId` = the id the app picked. */
  prompt: z.string().optional(), sessionId: z.uuid().optional(),
  worktree: z.boolean(),
  model: z.string().min(1).nullable(),
  /** Omitted = the daemon's `owned.permissionMode` (default `default`); `bypassPermissions` needs `owned.allowBypass`. */
  permissionMode: permissionModeSchema.optional(),
  /** The name of one of `machine.homes`; an unknown name is refused. Omitted = the machine's first home. */
  home: z.string().min(1).optional(),
  /** true: start the chat in a visible terminal window on the machine (feature "open-terminal") instead of in the daemon. */
  terminal: z.boolean().optional(),
  /** The id of the agent that runs the chat (one of the machine's agents with the capability "start"). Omitted = the machine's default agent, Claude. */
  agent: agentSchema.optional(),
});
/** `clientMessageId` (optional, #325): the app's outbox id, the same on a resend; a repeated id runs the prompt once and answers like the first time. */
export const coordinatorRequestSchema = z.object({ prompt: z.string().min(1), clientMessageId: z.string().min(1).max(100).optional() });
export const deviceRequestSchema = z.object({
  apnsToken: z.string().regex(/^[0-9a-f]{64,200}$/),
  environment: apnsEnvironmentSchema,
  name: z.string().min(1).max(NAME_MAX_LENGTH),
  notifications: z.array(notificationTypeSchema),
});
