// When a peer stops answering and when it answers again: one line each, never one per probe cycle. A computer that
// sleeps is a normal state, so "no answer" is info; a peer that refuses the hub or answers with something it cannot
// read is a warning, still logged once when it goes away.
import type { HubReason } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import type { Logger, LogFields } from "../core/log.js";

const NO_ANSWER: ReadonlySet<HubReason> = new Set(["slow", "not-reachable", "not-on-tailscale"]);

export const PEER_AWAY = "hub_peer_away";
export const PEER_BACK = "hub_peer_back";

export type Absence = { reason: HubReason | null; detail: string | null };

export type Presence = {
  /** The peer answered the probe and its session list. Logs its return, with how long it was away. */
  answered(): void;
  /** The peer is away. Logs only the first cycle of an absence. */
  away(absence: Absence): void;
};

/** True when `error` says the peer did not answer at all (asleep, off the tailnet), not that it answered badly. */
export const isNoAnswer = (error: unknown): boolean => error instanceof FardeskError && error.code === "machine_offline";

/** The hub's one log rule for a peer: no answer at all is a normal state (info), any other trouble a warning. */
export function logByAnswer(log: Logger, event: string, fields: LogFields, noAnswer: boolean): void {
  if (noAnswer) log.info(event, fields);
  else log.warn(event, fields);
}

export function createPresence(peer: string, log: Logger, now: () => number = Date.now): Presence {
  let since: number | null = null;
  return {
    answered(): void {
      if (since === null) return;
      log.info(PEER_BACK, { peer, awayMs: now() - since });
      since = null;
    },
    away({ reason, detail }): void {
      if (since !== null) return;
      since = now();
      logByAnswer(log, PEER_AWAY, { peer, reason, detail }, reason !== null && NO_ANSWER.has(reason));
    },
  };
}
