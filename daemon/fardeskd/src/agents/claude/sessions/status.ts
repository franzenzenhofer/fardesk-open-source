// The one function that turns what we know about a session into the contract SessionSummary
// (the "Session status mapping" table in docs/DAEMON.md).
import { createHash } from "node:crypto";
import type { SessionFacts } from "../../types.js";
import type { ReplyMode, SessionStatus, SessionSummary, WaitingReason } from "../../../contract/schema.js";
import { countBackgroundJobs } from "../transcript/background.js";
import type { TranscriptSummary } from "../transcript/index.js";
import type { TaskItem } from "../transcript/tasks.js";
import type { LiveProcess } from "./claudeRegistry.js";
import { BYPASS_PERMISSIONS, knownPermissionMode } from "./permissionMode.js";
import { STARTING_CAPABILITIES, claudeSessionCapabilities } from "../sessionCapabilities.js";
import type { PendingKind } from "../../../sessions/storeDeps.js";

const WAITING_SUMMARIES: Record<WaitingReason, string> = {
  permission: "Needs approval",
  question: "Needs answer",
  terminal: "Needs you at the computer",
  dialog: "Claude Code asks",
};

export type StatusInput = {
  id: string;
  process: LiveProcess | null;
  summary: TranscriptSummary;
  transcriptMtimeMs: number | null;
  owned: boolean;
  ownedBusy: boolean;
  pendingKind: PendingKind | null;
  /** The Claude home of this process has `crossSessionInbound: "accept"`: bypass-mode sessions read their inbox. */
  crossSessionAccepted: boolean;
  /** The terminal can be typed into, so replies work without an inbox. */
  typable?: boolean;
  /** How many shell processes the Claude process has as children right now; absent or null: the process table is not read yet. */
  shellChildren?: number | null;
  /** The configured name of the Claude home the session lives in. */
  home: string | null;
  /** The phone answered a request within the last registry polls: a registry that still says "waiting" is that same dialog closing. */
  answeredJustNow?: boolean;
  /** When to call a working session stalled: no movement for `afterMs`, or `toolAfterMs` while a tool call runs. Absent: never. */
  stall?: StallRules;
};

/**
 * `workingSinceMs`: when this daemon first saw the current turn working; null when it sees it working only now. The
 * stall clock never starts before it: a chat resumed days after its last line is working at once while its last
 * change is still that old line (#236).
 */
export type StallRules = { now: number; afterMs: number; toolAfterMs: number; workingSinceMs: number | null };

/** The registry status words this daemon knows (Claude Code writes them). Any other word is a state it cannot show. */
const KNOWN_REGISTRY_STATUSES: ReadonlySet<string> = new Set(["busy", "idle", "waiting", "shell"]);
const isUnknownStatus = (process: LiveProcess): boolean => !KNOWN_REGISTRY_STATUSES.has(process.status);

export type SessionTimes = { startedAt: string; updatedAt: string };

export function resolveCwd(input: Pick<StatusInput, "process" | "summary">): string | null {
  return input.process?.cwd ?? input.summary.cwd;
}

function isoOf(ms: number): string {
  return new Date(ms).toISOString();
}

function newest(candidates: (number | null)[]): number | null {
  const known = candidates.filter((value): value is number => value !== null);
  return known.length === 0 ? null : Math.max(...known);
}

function parsedMs(iso: string | null): number | null {
  return iso === null ? null : Date.parse(iso);
}

export function resolveTimes(input: Pick<StatusInput, "process" | "summary" | "transcriptMtimeMs">): SessionTimes | null {
  const { process, summary, transcriptMtimeMs } = input;
  const startedAt = parsedMs(summary.startedAt) ?? process?.startedAt ?? transcriptMtimeMs;
  const updatedAt = newest([parsedMs(summary.updatedAt), process?.updatedAt ?? null, transcriptMtimeMs]);
  if (startedAt === null || updatedAt === null) return null;
  return { startedAt: isoOf(Math.min(startedAt, updatedAt)), updatedAt: isoOf(updatedAt) };
}

function titleOf(input: StatusInput, cwd: string): string {
  const lastSegment = cwd.split("/").findLast((part) => part !== "");
  return input.summary.title ?? input.process?.name ?? lastSegment ?? cwd;
}

function registryStatus(process: LiveProcess | null, busy: boolean): SessionStatus {
  if (process === null) return busy ? "working" : "idle";
  return process.status === "busy" || busy ? "working" : "idle";
}

function statusOf(input: StatusInput, waitingFor: WaitingReason | null): SessionStatus {
  const live = input.process !== null || input.owned;
  if (!live) return "ended";
  if (waitingFor !== null) return "waiting";
  return registryStatus(input.process, input.owned && input.ownedBusy);
}

// A bare registry "waiting" with no request held for the phone is a dialog open at the computer, never an approval.
// A status word this daemon does not know is treated the same: the session may be blocked, so it must not read "your turn".
function waitingOf(input: StatusInput): WaitingReason | null {
  if (input.process === null && !input.owned) return null;
  if (input.pendingKind !== null) return input.pendingKind;
  if (input.process === null || input.answeredJustNow === true) return null;
  return input.process.status === "waiting" || isUnknownStatus(input.process) ? "terminal" : null;
}

function terminalDetail(process: LiveProcess | null): string {
  if (process === null) return "";
  return KNOWN_REGISTRY_STATUSES.has(process.status) ? (process.waitingFor?.trim() ?? "") : `state "${process.status}"`;
}

/**
 * Since when a working session has not moved, once that is longer than the limit: its last transcript or registry
 * change, but never before the start of its turn as this daemon saw it.
 */
function stalledSinceOf(input: StatusInput, status: SessionStatus, times: SessionTimes): string | null {
  // null = not stalled: the summary then carries no stalledSince key at all.
  if (status !== "working" || input.stall === undefined) return null;
  const { now, afterMs, toolAfterMs, workingSinceMs } = input.stall;
  const limit = input.summary.pendingToolUse ? toolAfterMs : afterMs;
  const movedAt = Math.max(Date.parse(times.updatedAt), workingSinceMs ?? now);
  return now - movedAt >= limit ? isoOf(movedAt) : null;
}

const ATTENTION_ID_HEX = 32;

/**
 * The id of one wait at the computer (#260, feature "dismiss-attention"): a hash of what Claude Code's registry file says
 * about it. Claude Code rewrites that file only when something changes, and sets `statusUpdatedAt` (older versions:
 * `updatedAt` only) when the status changes, so the id holds for the whole wait and over a daemon restart (the file is
 * the same), and is new once the chat left the wait and waits again (a new status time), shows another dialog
 * (`waitingFor`) or is another process (`pid`).
 */
function attentionIdOf(process: LiveProcess): string {
  const since = process.statusUpdatedAt ?? process.updatedAt;
  const parts = [process.sessionId, String(process.pid), process.status, process.waitingFor ?? "", String(since)];
  return createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, ATTENTION_ID_HEX);
}

const attentionPart = (input: StatusInput, waitingFor: WaitingReason | null): Pick<SessionFacts, "attentionId"> =>
  (waitingFor === "terminal" && input.process !== null ? { attentionId: attentionIdOf(input.process) } : {});

function summaryOf(input: StatusInput, waitingFor: WaitingReason | null): string {
  if (waitingFor === null) return input.summary.summary;
  const base = WAITING_SUMMARIES[waitingFor];
  const dialog = terminalDetail(input.process);
  return waitingFor !== "terminal" || dialog === "" ? base : `${base}: ${dialog}`;
}

function replyModeOf(input: StatusInput, status: SessionStatus): ReplyMode {
  if (status === "ended") return "resume";
  if (input.owned) return "composer";
  const hasInbox = input.process?.messagingSocketPath != null;
  const inboxReadable = input.summary.permissionMode !== BYPASS_PERMISSIONS || input.crossSessionAccepted;
  return (hasInbox && inboxReadable) || input.typable === true ? "composer" : "takeover";
}

const tasksPart = (tasks: TaskItem[] | null): Pick<SessionSummary, "tasks"> => (tasks === null || tasks.length === 0 ? {} : { tasks });

const stalledPart = (since: string | null): Pick<SessionSummary, "stalledSince"> => (since === null ? {} : { stalledSince: since });

/** The keys that are absent, not null, when they do not apply. */
const optionalParts = (input: StatusInput, status: SessionStatus, times: SessionTimes): Pick<SessionSummary, "stalledSince" | "tasks"> => ({
  ...stalledPart(stalledSinceOf(input, status, times)),
  ...tasksPart(input.summary.tasks),
});

/** How the chat can be replied to and stopped, and what that makes possible (they are decided together). */
function replyPart(input: StatusInput, status: SessionStatus): Pick<SessionFacts, "replyMode" | "canStop" | "capabilities"> {
  const replyMode = replyModeOf(input, status);
  const canStop = status === "working" && (input.owned || input.process?.tmux != null);
  return { replyMode, canStop, capabilities: input.process?.starting === true ? [...STARTING_CAPABILITIES] : claudeSessionCapabilities({ status, replyMode, canStop }) };
}

export function buildSessionFacts(input: StatusInput, cwd: string, times: SessionTimes): SessionFacts {
  const waiting = waitingOf(input);
  const status = statusOf(input, waiting);
  return {
    id: input.id,
    title: titleOf(input, cwd),
    cwd,
    status,
    waitingFor: waiting,
    owned: input.owned,
    ...replyPart(input, status),
    background: status === "ended" ? 0 : countBackgroundJobs(input.summary.backgroundLaunches, input.process?.startedAt ?? null, input.shellChildren ?? null),
    summary: summaryOf(input, waiting),
    model: input.summary.model,
    pid: input.process?.pid ?? null,
    home: input.home,
    permissionMode: knownPermissionMode(input.summary.permissionMode),
    contextTokens: input.summary.contextTokens,
    cacheExpiresAt: input.summary.cacheExpiresAt,
    lastTurnAt: input.summary.lastTurnAt,
    ...optionalParts(input, status, times),
    ...attentionPart(input, waiting),
    startedAt: times.startedAt,
    updatedAt: times.updatedAt,
  };
}
