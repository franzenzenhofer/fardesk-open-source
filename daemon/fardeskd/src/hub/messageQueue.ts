// Hands the messages the hub keeps (heldMessages.ts) to their member once it is back: oldest first, each once, with the
// body the app sent (so its client message id too: the member's own check turns a second copy into the first answer).
// 2xx = delivered; a 4xx = failed for good with the member's words; no answer or a 5xx = it stays, and so does every
// message behind it (the order holds), until the next online turn or, while the member answers, the next try.
import { z } from "zod";
import { readPeerText } from "../core/boundedRead.js";
import { MS_PER_SECOND } from "../core/time.js";
import type { Logger } from "../core/log.js";
import type { HeldMessage, HeldMessages, MessageEnd } from "./heldMessages.js";
import type { PeerMonitor } from "./monitor.js";
import { isNoAnswer } from "./presence.js";

/** The deadline of one handed-over message: the same as a message the hub forwards. */
const SEND_TIMEOUT_MS = 30 * MS_PER_SECOND;
/** A member that answers but had trouble (5xx) is tried again after this long. */
export const RETRY_WHILE_ONLINE_MS = 10 * MS_PER_SECOND;
const ERROR_BYTES = 64_000;
const HTTP_CLIENT_ERROR = 400;
const HTTP_SERVER_ERROR = 500;
export const KEPT_MESSAGE_DELIVERED = "hub_kept_message_delivered";
export const KEPT_MESSAGE_FAILED = "hub_kept_message_failed";
const KEPT_MESSAGE_WAITS = "hub_kept_message_waits";

const errorWords = z.object({ error: z.object({ message: z.string().min(1) }) });

export type MessageQueue = {
  /** Hands what is kept for `member` over, oldest first, until one cannot be handed over now. One run per member at a time. */
  replay(member: string): Promise<void>;
  close(): void;
};

export type MessageQueueParts = {
  held: HeldMessages;
  peer: (name: string) => PeerMonitor | undefined;
  log: Logger;
  /** Hears each kept message its member refused for good (the hub pushes a notice). */
  onFailed?: (member: string, message: HeldMessage) => void;
};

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

/** One message: its end, or null when it must stay (no answer, a passing trouble). */
async function handOver(monitor: PeerMonitor, message: HeldMessage, log: Logger): Promise<MessageEnd | null> {
  const fields = { peer: monitor.name, sessionId: message.sessionId };
  if (!monitor.status().online) return null;
  try {
    const body = new TextEncoder().encode(message.body).buffer;
    const response = await monitor.call({ method: "POST", path: message.path, headers: message.headers, body, timeoutMs: SEND_TIMEOUT_MS });
    if (response.ok) return { state: "delivered" };
    if (response.status >= HTTP_CLIENT_ERROR && response.status < HTTP_SERVER_ERROR) return { state: "failed", reason: await refusal(response, monitor.name) };
    log.warn(KEPT_MESSAGE_WAITS, { ...fields, reason: `HTTP ${response.status}` });
    return null;
  } catch (error) {
    if (isNoAnswer(error)) log.info(KEPT_MESSAGE_WAITS, { ...fields, reason: String(error) });
    else log.warn(KEPT_MESSAGE_WAITS, { ...fields, reason: String(error) });
    return null;
  }
}

/** Hands over the first kept message each round (one that came meanwhile goes in the same run); false when one must stay. */
async function handAll(monitor: PeerMonitor, { held, log, onFailed }: MessageQueueParts): Promise<boolean> {
  const member = monitor.name;
  for (let message = held.list(member)[0]; message !== undefined; message = held.list(member)[0]) {
    const end = await handOver(monitor, message, log);
    if (end === null) return false;
    held.settle(member, message, end);
    if (end.state === "delivered") log.info(KEPT_MESSAGE_DELIVERED, { peer: member, sessionId: message.sessionId });
    else {
      log.warn(KEPT_MESSAGE_FAILED, { peer: member, sessionId: message.sessionId, reason: end.reason });
      onFailed?.(member, message);
    }
  }
  return true;
}

/** One pending try per member, after `RETRY_WHILE_ONLINE_MS`. */
function retryTimers(run: (member: string) => void): { later(member: string): void; close(): void } {
  const timers = new Map<string, NodeJS.Timeout>();
  return {
    later(member): void {
      if (timers.has(member)) return;
      const timer = setTimeout(() => {
        timers.delete(member);
        run(member);
      }, RETRY_WHILE_ONLINE_MS);
      timer.unref();
      timers.set(member, timer);
    },
    close(): void {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
}

export function createMessageQueue(parts: MessageQueueParts): MessageQueue {
  const { peer } = parts;
  const running = new Set<string>();
  const replay = async (member: string): Promise<void> => {
    const monitor = peer(member);
    if (monitor === undefined || running.has(member)) return;
    running.add(member);
    try {
      if (!(await handAll(monitor, parts)) && monitor.status().online) timers.later(member);
    } finally {
      running.delete(member);
    }
  };
  const timers = retryTimers((member) => { void replay(member); });
  return { replay, close: (): void => { timers.close(); } };
}
