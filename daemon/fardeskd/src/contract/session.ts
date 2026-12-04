// One chat in the list (`GET /v1/sessions`, the stream). Re-exported by contract/schema.ts.
import { z } from "zod";
import { agentSchema, capabilitySchema } from "./agent.js";
import { attentionIdSchema } from "./attention.js";
import { familyKeySchema } from "./family.js";
import { labelColorSchema, sessionLabelSchema } from "./label.js";
import { isoTimestamp, permissionModeSchema, replyModeSchema, sessionStatusSchema, waitingReasonSchema } from "./states.js";

export const taskItemSchema = z.object({
  id: z.string().min(1),
  subject: z.string().min(1),
  status: z.enum(["pending", "in_progress", "completed"]),
  /** The present-tense form of the subject ("Running the tests"), when Claude gave one. */
  activeForm: z.string().min(1).optional(),
});

export const sessionSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  cwd: z.string().min(1),
  status: sessionStatusSchema,
  waitingFor: waitingReasonSchema.nullable(),
  owned: z.boolean(),
  agent: agentSchema,
  replyMode: replyModeSchema,
  canStop: z.boolean(),
  /** Background tasks (run_in_background commands, background agents, monitors) the session started and that have not finished; 0 for a stopped session. Status stays "idle": the app says "Working in the background" when idle and this is above 0. */
  background: z.number().int().nonnegative(),
  summary: z.string(),
  model: z.string().nullable(),
  pid: z.number().int().positive().nullable(),
  /** The name of the Claude home (account) the session lives in, never its path. */
  home: z.string().min(1).nullable(),
  muted: z.boolean(),
  label: sessionLabelSchema,
  /** The automatic colour of the session, one of the presets, chosen by the daemon so every device shows the same; the user's `label.color` wins. */
  autoColor: labelColorSchema.nullable(),
  /** The mode of the session's last turn (from the transcript); null when the transcript has none. */
  permissionMode: permissionModeSchema.nullable(),
  /** Context size of the last turn: input + cache read + cache creation tokens of the last main assistant message. */
  contextTokens: z.number().int().nonnegative().nullable(),
  /** When the prompt cache of the last turn goes cold (its timestamp + 5 min or 1 h, by the cache bucket it used). */
  cacheExpiresAt: isoTimestamp.nullable(),
  /** When the last turn ended (its last main assistant message); null right after a compaction. Claude Code shows its
   *  "new task? /clear to save N tokens" hint from this: 75 min idle and 100k tokens or more. */
  lastTurnAt: isoTimestamp.nullable(),
  /** Since when a working session has not moved (no transcript line, no registry change) for longer than the stall limit. Present only while it is stalled. */
  stalledSince: isoTimestamp.optional(),
  /** Only on an ended session whose process went away in the middle of something (a crash, a killed process, a closed tab): what it was doing. Absent after a normal end, and after a daemon restart. */
  endedWhile: z.enum(["working", "waiting"]).optional(),
  /** The chat's tasklist (Claude Code's task tools), in order, at most 50 items. Absent when the chat has none. Feature "tasklist". */
  tasks: z.array(taskItemSchema).min(1).optional(),
  /** What can be done with this chat right now: a subset of its agent's capabilities (UI hint; the action still validates). Absent from an older daemon. Feature "agent-capabilities". */
  capabilities: z.array(capabilitySchema).optional(),
  family: familyKeySchema.optional(), // chats of one project share it (contract/family.ts); absent: none, or an older daemon
  /** The id of the chat's current wait at the computer (`waitingFor: "terminal"`): the same for the whole wait, also over a daemon restart, new for every new wait. Absent when there is none, or from an older daemon. Feature "dismiss-attention". */
  attentionId: attentionIdSchema.optional(),
  /** The owner dismissed this wait (`attentionId`) from a phone: the chat still waits at the computer, but no longer needs him; it leaves every needs-you count until it waits anew. Absent otherwise. Feature "dismiss-attention". */
  attentionDismissed: z.literal(true).optional(),
  startedAt: isoTimestamp,
  updatedAt: isoTimestamp,
});
