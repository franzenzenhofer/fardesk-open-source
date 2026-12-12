// A request the hub kept for a member (a fan-out delivery, a kept message) posted to that member, and one rule for what
// the answer means, so the fan-out and the message queue cannot drift apart: 2xx = taken; 408, 429 and 5xx = try later
// (the member was busy or had trouble); any other 4xx = refused for good; no answer = try later.
import type { Logger, LogFields } from "../core/log.js";
import { MS_PER_SECOND } from "../core/time.js";
import type { PeerMonitor } from "./monitor.js";
import { isNoAnswer, logByAnswer } from "./presence.js";

/** A member that answers but cannot take it now is tried again after this long. */
export const RETRY_WHILE_ONLINE_MS = 10 * MS_PER_SECOND;
const HTTP_CLIENT_ERROR = 400;
const HTTP_SERVER_ERROR = 500;
/** Request timeout and too many requests: the member asks to be asked again. */
const TRY_LATER = new Set([408, 429]);

export type StoredRequest = { path: string; headers: Record<string, string>; body: string };

/** `noAnswer`: the member did not answer at all (away), unlike an answer that says "later". */
export type Posted = { kind: "taken" } | { kind: "refused"; response: Response } | { kind: "later"; reason: string; noAnswer: boolean };

export async function postStored(monitor: PeerMonitor, request: StoredRequest, timeoutMs: number): Promise<Posted> {
  if (!monitor.status().online) return { kind: "later", reason: "offline", noAnswer: true };
  try {
    const body = new TextEncoder().encode(request.body).buffer;
    const response = await monitor.call({ method: "POST", path: request.path, headers: request.headers, body, timeoutMs });
    if (response.ok) return { kind: "taken" };
    const later = response.status >= HTTP_SERVER_ERROR || response.status < HTTP_CLIENT_ERROR || TRY_LATER.has(response.status);
    return later ? { kind: "later", reason: `HTTP ${response.status}`, noAnswer: false } : { kind: "refused", response };
  } catch (error) {
    return { kind: "later", reason: String(error), noAnswer: isNoAnswer(error) };
  }
}

/** A member that is away is a normal state the monitor already logs once: info. A member that answered badly: a warning. */
export function logLater(log: Logger, event: string, fields: LogFields, later: { noAnswer: boolean }): void {
  logByAnswer(log, event, fields, later.noAnswer);
}

export type RetryTimers = { later(member: string): void; close(): void };

/** One pending try per member, after `delayMs`. */
export function retryTimers(run: (member: string) => void, delayMs: number): RetryTimers {
  const timers = new Map<string, NodeJS.Timeout>();
  return {
    later(member): void {
      if (timers.has(member)) return;
      const timer = setTimeout(() => {
        timers.delete(member);
        run(member);
      }, delayMs);
      timer.unref();
      timers.set(member, timer);
    },
    close(): void {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
}
