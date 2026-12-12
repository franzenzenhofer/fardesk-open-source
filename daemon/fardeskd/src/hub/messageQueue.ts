// Hands the messages the hub keeps (heldMessages.ts) to their member once it is back: oldest first, each once, with the
// body the app sent (so its client message id too: the member's own check turns a second copy into the first answer).
// The answer means what memberPost.ts says: taken = delivered; refused = failed for good with the member's words; "later"
// (408, 429, a 5xx) = it stays, and so does every message behind it in the same chat (the order holds per chat), while
// the other chats go on; no answer at all = the run stops. What stays is tried again on the next online turn or, while
// the member answers, after a short wait.
import { z } from "zod";
import { readPeerText } from "../core/boundedRead.js";
import { MS_PER_SECOND } from "../core/time.js";
import type { Logger } from "../core/log.js";
import type { HeldMessage, HeldMessages, MessageEnd } from "./heldMessages.js";
import { logLater, postStored, RETRY_WHILE_ONLINE_MS, retryTimers } from "./memberPost.js";
import type { PeerMonitor } from "./monitor.js";

/** The deadline of one handed-over message: the same as a message the hub forwards. */
const SEND_TIMEOUT_MS = 30 * MS_PER_SECOND;
const ERROR_BYTES = 64_000;
export const KEPT_MESSAGE_DELIVERED = "hub_kept_message_delivered";
export const KEPT_MESSAGE_FAILED = "hub_kept_message_failed";
const KEPT_MESSAGE_WAITS = "hub_kept_message_waits";
const KEPT_MESSAGE_NOT_RECORDED = "hub_kept_message_not_recorded";

const errorWords = z.object({ error: z.object({ message: z.string().min(1) }) });

export type MessageQueue = {
  /** Hands what is kept for `member` over, oldest first per chat. One run per member at a time. */
  replay(member: string): Promise<void>;
  close(): void;
};

export type MessageQueueParts = {
  held: HeldMessages;
  peer: (name: string) => PeerMonitor | undefined;
  log: Logger;
  /** Hears each kept message its member refused for good (the hub pushes a notice). */
  onFailed?: (member: string, message: HeldMessage) => void;
  /** How long a member that answers waits for the next try; `RETRY_WHILE_ONLINE_MS` unless a test sets it. */
  retryMs?: number;
};

/** A message the member took or refused whose end the file did not take yet: it is recorded, never sent again. */
type Taken = { message: HeldMessage; end: MessageEnd };

/** The member's own words for a refusal, else its status. */
async function refusal(response: Response, member: string): Promise<string> {
  try {
    const parsed = errorWords.safeParse(JSON.parse(await readPeerText(response, ERROR_BYTES, member)));
    if (parsed.success) return parsed.data.error.message;
  } catch {
    // An answer that is no error body: the status says it.
  }
  return `${member} answered HTTP ${response.status}`;
}

/** One message: its end, "later" (the member answered, not now) or "away" (no answer: the run stops). */
async function handOver(monitor: PeerMonitor, message: HeldMessage, log: Logger): Promise<MessageEnd | "later" | "away"> {
  const posted = await postStored(monitor, message, SEND_TIMEOUT_MS);
  if (posted.kind === "taken") return { state: "delivered" };
  if (posted.kind === "refused") return { state: "failed", reason: await refusal(posted.response, monitor.name) };
  logLater(log, KEPT_MESSAGE_WAITS, { peer: monitor.name, sessionId: message.sessionId, reason: posted.reason }, posted);
  return posted.noAnswer ? "away" : "later";
}

function report(member: string, { message, end }: Taken, { log, onFailed }: MessageQueueParts): void {
  if (end.state === "delivered") log.info(KEPT_MESSAGE_DELIVERED, { peer: member, sessionId: message.sessionId });
  else {
    log.warn(KEPT_MESSAGE_FAILED, { peer: member, sessionId: message.sessionId, reason: end.reason });
    onFailed?.(member, message);
  }
}

/** Writes the end; a write that fails is logged and the end waits in memory for the next run (false). */
function record(member: string, { message, end }: Taken, { held, log }: MessageQueueParts): boolean {
  try {
    held.settle(member, message, end);
    return true;
  } catch (error) {
    log.error(KEPT_MESSAGE_NOT_RECORDED, { peer: member, sessionId: message.sessionId, reason: String(error) });
    return false;
  }
}

/** Records the ends an earlier run could not write, oldest first; false while one still cannot be written. */
function recordTaken(member: string, taken: Taken[], parts: MessageQueueParts): boolean {
  for (let first = taken[0]; first !== undefined; first = taken[0]) {
    if (!record(member, first, parts)) return false;
    taken.shift();
  }
  return true;
}

/** Hands over the oldest message of a chat not held back in this run (one that came meanwhile goes too); false when one stays. */
async function handAll(monitor: PeerMonitor, parts: MessageQueueParts, taken: Taken[]): Promise<boolean> {
  const member = monitor.name;
  if (!recordTaken(member, taken, parts)) return false;
  const heldBack = new Set<string>();
  const next = (): HeldMessage | undefined => parts.held.list(member).find((entry) => !heldBack.has(entry.sessionId));
  for (let message = next(); message !== undefined; message = next()) {
    const end = await handOver(monitor, message, parts.log);
    if (end === "away") return false;
    if (end === "later") heldBack.add(message.sessionId);
    else {
      report(member, { message, end }, parts);
      if (!record(member, { message, end }, parts)) taken.push({ message, end });
      if (taken.length > 0) return false;
    }
  }
  return heldBack.size === 0;
}

export function createMessageQueue(parts: MessageQueueParts): MessageQueue {
  const running = new Set<string>();
  const taken = new Map<string, Taken[]>();
  const replay = async (member: string): Promise<void> => {
    const monitor = parts.peer(member);
    if (monitor === undefined || running.has(member)) return;
    running.add(member);
    try {
      const unrecorded = taken.get(member) ?? [];
      taken.set(member, unrecorded);
      // An end that waits to be written is tried again also while the member is away.
      if (!(await handAll(monitor, parts, unrecorded)) && (monitor.status().online || unrecorded.length > 0)) timers.later(member);
    } finally {
      running.delete(member);
    }
  };
  const timers = retryTimers((member) => { void replay(member); }, parts.retryMs ?? RETRY_WHILE_ONLINE_MS);
  return { replay, close: (): void => { timers.close(); } };
}
