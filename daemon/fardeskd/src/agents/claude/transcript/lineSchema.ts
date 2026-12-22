// Lenient zod schemas for the transcript fields the feed uses. Claude Code owns the format, so
// every object is loose and unknown line types or blocks are skipped (and counted), never fatal.
import { z } from "zod";
import { parseJsonOrUndefined } from "../homes/files.js";
import { createParseStats } from "./lineTypes.js";
import { goalText } from "./systemText.js";
import { parseUsage } from "./usage.js";
import type { ContentBlock, ParseStats, PeerOrigin, TranscriptLine } from "./lineTypes.js";

export { createParseStats };

export const PEER_ORIGIN_KIND = "peer";

const toolResultPartsSchema = z.array(z.looseObject({ type: z.string(), text: z.string().optional() }));

const blockSchema = z.discriminatedUnion("type", [
  z.looseObject({ type: z.literal("text"), text: z.string() }),
  z.looseObject({ type: z.literal("image") }),
  z.looseObject({
    type: z.literal("tool_use"),
    id: z.string().min(1),
    name: z.string().min(1),
    input: z.record(z.string(), z.unknown()),
  }),
  z.looseObject({
    type: z.literal("tool_result"),
    tool_use_id: z.string().min(1),
    is_error: z.boolean().optional(),
    content: z.unknown().optional(),
  }),
]);

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  const parts = toolResultPartsSchema.safeParse(content);
  if (!parts.success) return "";
  return parts.data.flatMap((part) => (part.text === undefined ? [] : [part.text])).join("\n");
}

function toBlock(block: z.infer<typeof blockSchema>): ContentBlock {
  switch (block.type) {
    case "text":
      return { type: "text", text: block.text };
    case "image":
      return { type: "image" };
    case "tool_use":
      return { type: "tool_use", id: block.id, name: block.name, input: block.input };
    case "tool_result":
      return {
        type: "tool_result",
        toolUseId: block.tool_use_id,
        isError: block.is_error === true,
        text: resultText(block.content),
      };
  }
}

// Thinking, redacted thinking and any block type the feed does not know are dropped right here.
function toBlocks(content: string | unknown[]): ContentBlock[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  return content.flatMap((item) => {
    const parsed = blockSchema.safeParse(item);
    return parsed.success ? [toBlock(parsed.data)] : [];
  });
}

const contentSchema = z.union([z.string(), z.array(z.unknown())]);
// A time with an offset is read too and carried on as UTC: the contract's timestamps end in "Z".
const timestampSchema = z.iso
  .datetime({ offset: true })
  .transform((value) => (value.endsWith("Z") ? value : new Date(value).toISOString()));

const lineBase = {
  uuid: z.string().min(1),
  timestamp: timestampSchema,
  isSidechain: z.boolean().default(false),
  cwd: z.string().optional(),
};

const originSchema = z.looseObject({
  kind: z.string().optional(),
  from: z.string().optional(),
  name: z.string().optional(),
  body: z.string().optional(),
  senderTaskId: z.string().optional(),
});

function peerOf(origin: z.infer<typeof originSchema> | undefined): PeerOrigin | null {
  if (origin?.kind !== PEER_ORIGIN_KIND) return null;
  return { from: origin.from ?? null, name: origin.name ?? null, body: origin.body ?? null, isSubagent: origin.senderTaskId !== undefined };
}

const userSchema = z
  .looseObject({
    ...lineBase,
    type: z.literal("user"),
    message: z.looseObject({ content: contentSchema }),
    isMeta: z.boolean().default(false),
    isCompactSummary: z.boolean().default(false),
    origin: originSchema.optional(),
    permissionMode: z.string().optional(),
    toolDenialKind: z.string().optional(),
    toolUseResult: z.unknown().optional(),
  })
  .transform(
    (raw): TranscriptLine => ({
      type: "user",
      uuid: raw.uuid,
      timestamp: raw.timestamp,
      isSidechain: raw.isSidechain,
      cwd: raw.cwd ?? null,
      isMeta: raw.isMeta,
      isCompactSummary: raw.isCompactSummary,
      originKind: raw.origin?.kind ?? null,
      peer: peerOf(raw.origin),
      queuedPrompt: false,
      permissionMode: raw.permissionMode ?? null,
      denialKind: raw.toolDenialKind ?? null,
      toolUseResult: raw.toolUseResult,
      blocks: toBlocks(raw.message.content),
    }),
  );

// A message typed into a working session is absorbed mid-turn and the transcript records it only as
// this attachment (no user line). Other command modes (task notifications, scheduled tasks) are not prompts.
const QUEUED_PROMPT_MODE = "prompt";
const queuedPromptSchema = z
  .looseObject({
    ...lineBase,
    type: z.literal("attachment"),
    attachment: z.looseObject({
      type: z.literal("queued_command"),
      prompt: z.union([z.string().min(1), z.array(z.unknown()).min(1)]),
      commandMode: z.literal(QUEUED_PROMPT_MODE),
      origin: originSchema.optional(),
    }),
  })
  .transform(
    (raw): TranscriptLine => ({
      type: "user",
      uuid: raw.uuid,
      timestamp: raw.timestamp,
      isSidechain: raw.isSidechain,
      cwd: raw.cwd ?? null,
      isMeta: false,
      isCompactSummary: false,
      originKind: raw.attachment.origin?.kind ?? null,
      peer: peerOf(raw.attachment.origin),
      queuedPrompt: true,
      permissionMode: null,
      denialKind: null,
      toolUseResult: undefined,
      blocks: toBlocks(raw.attachment.prompt),
    }),
  );

// Claude Code writes its own notices (interrupts, API errors) as assistant lines of this model with all-zero usage:
// they are not a model answer, so they carry neither a model nor a context size.
const SYNTHETIC_MODEL = "<synthetic>";
const isSynthetic = (model: string | undefined): boolean => model === SYNTHETIC_MODEL;

const assistantSchema = z
  .looseObject({
    ...lineBase,
    type: z.literal("assistant"),
    message: z.looseObject({
      content: contentSchema,
      model: z.string().optional(),
      id: z.string().optional(),
      usage: z.unknown().optional(),
    }),
  })
  .transform(
    (raw): TranscriptLine => ({
      type: "assistant",
      uuid: raw.uuid,
      timestamp: raw.timestamp,
      isSidechain: raw.isSidechain,
      cwd: raw.cwd ?? null,
      model: isSynthetic(raw.message.model) ? null : (raw.message.model ?? null),
      messageId: raw.message.id ?? null,
      usage: isSynthetic(raw.message.model) ? null : parseUsage(raw.message.usage),
      blocks: toBlocks(raw.message.content),
    }),
  );

const errorSchema = z.looseObject({ message: z.string().min(1) });
const compactMetadataSchema = z.looseObject({ postTokens: z.number().int().nonnegative() });

const systemSchema = z
  .looseObject({
    ...lineBase,
    type: z.literal("system"),
    subtype: z.string().min(1),
    content: z.string().optional(),
    level: z.string().optional(),
    error: z.unknown().optional(),
    compactMetadata: z.unknown().optional(),
  })
  .transform(
    (raw): TranscriptLine => ({
      type: "system",
      uuid: raw.uuid,
      timestamp: raw.timestamp,
      isSidechain: raw.isSidechain,
      cwd: raw.cwd ?? null,
      subtype: raw.subtype,
      content: raw.content ?? null,
      errorMessage: errorSchema.safeParse(raw.error).data?.message ?? null,
      level: raw.level ?? null,
      compactPostTokens: compactMetadataSchema.safeParse(raw.compactMetadata).data?.postTokens ?? null,
    }),
  );

// Two attachments the terminal shows as a line of the chat: the state of a goal and the words of a hook for the user.
const shownAttachmentSchema = z
  .looseObject({
    ...lineBase,
    type: z.literal("attachment"),
    attachment: z.discriminatedUnion("type", [
      z
        .looseObject({
          type: z.literal("goal_status"),
          met: z.boolean(),
          sentinel: z.boolean().default(false),
          condition: z.string(),
          reason: z.string().default(""),
        })
        .transform((goal) => ({ subtype: goal.type, content: goalText(goal) })),
      z.looseObject({ type: z.literal("hook_system_message"), content: z.string() }).transform((hook) => ({ subtype: hook.type, content: hook.content })),
    ]),
  })
  .transform(
    (raw): TranscriptLine => ({
      type: "system",
      uuid: raw.uuid,
      timestamp: raw.timestamp,
      isSidechain: raw.isSidechain,
      cwd: raw.cwd ?? null,
      subtype: raw.attachment.subtype,
      content: raw.attachment.content,
      errorMessage: null,
      level: null,
      compactPostTokens: null,
    }),
  );

const aiTitleSchema = z
  .looseObject({ type: z.literal("ai-title"), aiTitle: z.string().min(1) })
  .transform((raw): TranscriptLine => ({ type: "title", source: "ai", title: raw.aiTitle }));
const agentNameSchema = z
  .looseObject({ type: z.literal("agent-name"), agentName: z.string().min(1) })
  .transform((raw): TranscriptLine => ({ type: "title", source: "custom", title: raw.agentName }));
const customTitleSchema = z
  .looseObject({ type: z.literal("custom-title"), customTitle: z.string().min(1) })
  .transform((raw): TranscriptLine => ({ type: "title", source: "custom", title: raw.customTitle }));
const permissionModeSchema = z
  .looseObject({ type: z.literal("permission-mode"), permissionMode: z.string().min(1) })
  .transform((raw): TranscriptLine => ({ type: "permission-mode", permissionMode: raw.permissionMode }));

// A finished background task is reported as a task-notification. While the main thread is busy Claude Code only
// queues it (queue-operation lines, or a queued_command attachment of another mode) and folds the text into another
// message, so there is no user line of its own. Only the text matters, to close the task.
const noticeText = z.string().refine((text) => text.includes("<task-notification>"));
const toNotice = (text: string): TranscriptLine => ({ type: "task-notice", text });
const queueNoticeSchema = z
  .looseObject({ type: z.literal("queue-operation"), content: noticeText })
  .transform((raw) => toNotice(raw.content));
const attachmentNoticeSchema = z
  .looseObject({
    type: z.literal("attachment"),
    attachment: z.looseObject({ type: z.literal("queued_command"), prompt: noticeText }),
  })
  .transform((raw) => toNotice(raw.attachment.prompt));

const KEPT_LINE_SCHEMAS = {
  user: userSchema,
  attachment: z.union([queuedPromptSchema, attachmentNoticeSchema, shownAttachmentSchema]),
  "queue-operation": queueNoticeSchema,
  assistant: assistantSchema,
  system: systemSchema,
  "ai-title": aiTitleSchema,
  "agent-name": agentNameSchema,
  "custom-title": customTitleSchema,
  "permission-mode": permissionModeSchema,
} as const;

const typeProbeSchema = z.looseObject({ type: z.string() });

function isKeptType(type: string): type is keyof typeof KEPT_LINE_SCHEMAS {
  return Object.hasOwn(KEPT_LINE_SCHEMAS, type);
}

/** A line that does not fit: its type (null when it has none) and the first problem; never the text of the line. */
export type InvalidLine = { type: string | null; problem: string };

function firstProblem(error: z.ZodError): string {
  const issue = error.issues[0];
  return issue === undefined ? "does not fit the schema" : `${issue.path.join(".")}: ${issue.message}`;
}

// null = blank line, invalid JSON, or a line type the feed does not need. An invalid line is counted and, with
// `onInvalid`, reported: a caller that parses only complete lines logs it, so a changed format does not go unnoticed.
export function parseLine(raw: string, stats: ParseStats = createParseStats(), onInvalid?: (line: InvalidLine) => void): TranscriptLine | null {
  if (raw.trim() === "") {
    stats.blank += 1;
    return null;
  }
  const probe = typeProbeSchema.safeParse(parseJsonOrUndefined(raw));
  if (!probe.success) {
    stats.invalid += 1;
    onInvalid?.({ type: null, problem: "not a JSON object with a type" });
    return null;
  }
  const type = probe.data.type;
  if (!isKeptType(type)) {
    stats.skipped += 1;
    return null;
  }
  const line = KEPT_LINE_SCHEMAS[type].safeParse(probe.data);
  if (!line.success) {
    // Most attachments are not queued prompts and most queue operations carry no notification: skipped, not malformed.
    if (type === "attachment" || type === "queue-operation") stats.skipped += 1;
    else {
      stats.invalid += 1;
      onInvalid?.({ type, problem: firstProblem(line.error) });
    }
    return null;
  }
  stats.parsed += 1;
  return line.data;
}
