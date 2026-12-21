// A message sent to a working chat is answered "queued" after 600 ms, but Claude Code keeps that queue in its process:
// an interrupt, a crash, /clear, a restart or a dialog drops it without a trace (#446). This watch keeps looking at the
// transcript after the answer. When the chat goes idle and the message never reached it, the message is typed once
// more; when that fails too, it is lost, and the phone is told so.
import type { SessionStatus } from "../../../contract/schema.js";
import { errorFields } from "../../../core/errorFields.js";
import type { Logger } from "../../../core/log.js";
import { outcomeOf, type MessageOutcome } from "../foreign/delivery.js";
import type { MessageFate, MessageSettle } from "../../types.js";

export const QUEUE_WATCH_MAX_AGE_MS = 60 * 60 * 1000;
export const QUEUE_WATCH_MAX_MESSAGES = 50;
/** One look every this many delivery polls, and how long a chat must stay idle before a missing message is typed again (the transcript may be a moment behind). */
const TICK_POLLS = 5;
const IDLE_GRACE_POLLS = 15;

export type QueueWatchTiming = { tickMs: number; idleGraceMs: number; maxAgeMs: number; maxMessages: number };

export function queueWatchTiming(deliveryPollMs: number): QueueWatchTiming {
  return { tickMs: deliveryPollMs * TICK_POLLS, idleGraceMs: deliveryPollMs * IDLE_GRACE_POLLS, maxAgeMs: QUEUE_WATCH_MAX_AGE_MS, maxMessages: QUEUE_WATCH_MAX_MESSAGES };
}

export type WatchedMessage = {
  sessionId: string;
  text: string;
  /** What the transcript gained since the message was sent. */
  readLines: () => string[];
  settle: MessageSettle;
};

/** What typing the message again gave: its outcome and a reader of the transcript from that moment. */
export type Retyped = { outcome: MessageOutcome; readLines: () => string[] };

export type QueueWatchDeps = {
  /** The chat's status now; null when the chat is gone. */
  statusOf: (sessionId: string) => SessionStatus | null;
  /** Re-reads the registry, so a status that just changed is seen. */
  poll: () => void;
  /** Types the text into the (idle) chat once more and waits for it like a first send; throws when the chat does not take it. */
  retype: (sessionId: string, text: string) => Promise<Retyped>;
  now: () => number;
  log: Logger;
  timing: QueueWatchTiming;
};

type Entry = { message: WatchedMessage; startedAt: number; idleSince: number | null; retyped: boolean; busy: boolean };

const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class QueueWatch {
  private readonly entries = new Set<Entry>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly deps: QueueWatchDeps) {}

  watch(message: WatchedMessage): void {
    if (this.entries.size >= this.deps.timing.maxMessages) {
      const oldest = this.entries.values().next().value;
      if (oldest !== undefined) this.finish(oldest, "forgotten", "too many queued messages to watch");
    }
    this.entries.add({ message, startedAt: this.deps.now(), idleSince: null, retyped: false, busy: false });
    this.timer ??= setInterval(() => { this.tick(); }, this.deps.timing.tickMs);
    this.timer.unref();
  }

  /** Settles every message of the chat as lost: the chat ended, the queue went with it. */
  endSession(sessionId: string, reason: string): void {
    for (const entry of [...this.entries]) if (entry.message.sessionId === sessionId) this.finish(entry, "lost", reason);
  }

  /** How many messages are watched. */
  size(): number {
    return this.entries.size;
  }

  close(): void {
    this.stopTimer();
    for (const entry of [...this.entries]) this.finish(entry, "forgotten", "the daemon stopped");
  }

  private stopTimer(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  private finish(entry: Entry, fate: MessageFate, reason: string): void {
    if (!this.entries.delete(entry)) return;
    this.deps.log.info("queued_message_settled", { sessionId: entry.message.sessionId, fate, reason });
    entry.message.settle(fate, reason);
    if (this.entries.size === 0) this.stopTimer();
  }

  private tick(): void {
    this.deps.poll();
    for (const entry of [...this.entries]) {
      if (entry.busy) continue;
      try {
        this.look(entry);
      } catch (error) {
        this.deps.log.warn("queued_message_unreadable", { sessionId: entry.message.sessionId, ...errorFields(error) });
        this.finish(entry, "forgotten", `the transcript could not be read: ${describe(error)}`);
      }
    }
  }

  private look(entry: Entry): void {
    const { sessionId, text, readLines } = entry.message;
    if (outcomeOf(readLines(), text) === "delivered") {
      this.finish(entry, "delivered", "seen in the transcript");
      return;
    }
    const status = this.deps.statusOf(sessionId);
    if (status === null || status === "ended") {
      this.finish(entry, "lost", "the chat ended before it read the message");
      return;
    }
    if (status !== "idle") {
      entry.idleSince = null;
      if (this.deps.now() - entry.startedAt > this.deps.timing.maxAgeMs) this.finish(entry, "forgotten", "the chat kept working too long to keep watching");
      return;
    }
    this.whenIdle(entry);
  }

  /** The chat is idle and the message is not in the transcript: after the grace, type it once more; the second time it is lost. */
  private whenIdle(entry: Entry): void {
    entry.idleSince ??= this.deps.now();
    if (this.deps.now() - entry.idleSince < this.deps.timing.idleGraceMs) return;
    if (entry.retyped) {
      this.finish(entry, "lost", "the chat went idle twice without showing the message");
      return;
    }
    this.retype(entry).catch((error: unknown) => { this.deps.log.error("queued_message_retype_crashed", errorFields(error)); });
  }

  private async retype(entry: Entry): Promise<void> {
    entry.busy = true;
    entry.retyped = true;
    try {
      const again = await this.deps.retype(entry.message.sessionId, entry.message.text);
      if (again.outcome === "delivered") {
        this.finish(entry, "delivered", "typed again into the idle chat");
        return;
      }
      // The chat took it, then went busy again: watch the new copy until the next idle.
      entry.message = { ...entry.message, readLines: again.readLines };
      entry.idleSince = null;
    } catch (error) {
      this.deps.log.warn("queued_message_retype_failed", { sessionId: entry.message.sessionId, ...errorFields(error) });
      this.finish(entry, "lost", `typing it again failed: ${describe(error)}`);
    } finally {
      entry.busy = false;
    }
  }
}

export const createQueueWatch = (deps: QueueWatchDeps): QueueWatch => new QueueWatch(deps);
