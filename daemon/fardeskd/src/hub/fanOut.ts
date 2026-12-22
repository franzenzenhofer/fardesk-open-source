// One way for the hub to tell every member something (a device registered, a device revoked). Each delivery for a member
// goes into its pending list first and is sent from there, one at a time in the order they came: a revoke never overtakes
// a registration still on its way, and a delivery is removed only when it is the one that was sent, never a newer one
// with the same key. What the member cannot take now (offline, no answer, 408, 429, a 5xx: memberPost.ts) stays and is
// sent again when its monitor turns online and, while the member answers, after a short wait. A member that refuses for
// good (another 4xx: too old for the route, not allowed) is logged and the delivery is dropped: it would be refused again.
import { PEER_REQUEST_TIMEOUT_MS } from "../core/time.js";
import { errorMessage } from "../core/errors.js";
import type { Logger } from "../core/log.js";
import { logLater, postStored, RETRY_WHILE_ONLINE_MS, retryTimers } from "./memberPost.js";
import type { PeerMonitor } from "./monitor.js";
import { MAX_PENDING_PER_MEMBER } from "./pendingDeliveries.js";
import type { Delivery, PendingDeliveries } from "./pendingDeliveries.js";

export const KEPT_DELIVERED = "hub_kept_delivered";

export type FanOut = {
  /** Sends `delivery` to every member except the hub itself, all at once; what cannot be delivered now is kept for later. Problems go to `log` (the hub's own by default). */
  toMembers(delivery: Delivery, log?: Logger): Promise<void>;
  /** Sends what is kept for `member`, oldest first, until one cannot be delivered. */
  replay(member: string): Promise<void>;
  /** Drops what is kept under `key` for every member (the registration of a device that is revoked). */
  withdraw(key: string): void;
  close(): void;
};

export type FanOutParts = {
  /** The members the hub serves, without itself. */
  members: () => string[];
  peer: (name: string) => PeerMonitor | undefined;
  pending: PendingDeliveries;
  log: Logger;
  /** How long a member that answers waits for the next try; `RETRY_WHILE_ONLINE_MS` unless a test sets it. */
  retryMs?: number;
};

/** Sends what is kept for the member, oldest first (one that comes meanwhile goes too); false when one must stay. */
async function sendKept(monitor: PeerMonitor, pending: PendingDeliveries, log: Logger): Promise<boolean> {
  const member = monitor.name;
  for (let delivery = pending.list(member)[0]; delivery !== undefined; delivery = pending.list(member)[0]) {
    const posted = await postStored(monitor, delivery, PEER_REQUEST_TIMEOUT_MS);
    if (posted.kind === "later") {
      logLater(log, delivery.label, { peer: member, reason: `${posted.reason}, kept for later` }, posted);
      return false;
    }
    if (posted.kind === "taken") log.info(KEPT_DELIVERED, { peer: member, label: delivery.label });
    else log.warn(delivery.label, { peer: member, reason: `HTTP ${posted.response.status}` });
    pending.remove(member, delivery);
  }
  return true;
}

/** `sendKept`, and false too when a sent delivery cannot be taken off the file: it stays kept and goes again once the file takes writes. */
async function sendAndRecord(monitor: PeerMonitor, pending: PendingDeliveries, log: Logger): Promise<boolean> {
  try {
    return await sendKept(monitor, pending, log);
  } catch (error) {
    log.warn("hub_pending_not_recorded", { peer: monitor.name, reason: errorMessage(error) });
    return false;
  }
}

export function createFanOut({ members, peer, pending, log: ownLog, retryMs = RETRY_WHILE_ONLINE_MS }: FanOutParts): FanOut {
  const running = new Set<string>();
  // One run per member at a time: a delivery that comes during a run is sent by that run, after the ones before it.
  const run = async (member: string, log: Logger): Promise<void> => {
    const monitor = peer(member);
    if (monitor === undefined || running.has(member)) return;
    running.add(member);
    try {
      if (!(await sendAndRecord(monitor, pending, log)) && monitor.status().online) timers.later(member);
    } finally {
      running.delete(member);
    }
  };
  const timers = retryTimers((member) => { void run(member, ownLog); }, retryMs);
  const deliverTo = async (member: string, delivery: Delivery, log: Logger): Promise<void> => {
    const monitor = peer(member);
    if (monitor === undefined) return;
    const dropped = pending.add(member, delivery);
    if (dropped > 0) log.warn(delivery.label, { peer: member, reason: `more than ${MAX_PENDING_PER_MEMBER} kept, dropped the oldest ${dropped}` });
    // A member that is away is a normal state the monitor already logs once: info.
    if (monitor.status().online) await run(member, log);
    else log.info(delivery.label, { peer: member, reason: "offline, kept for later" });
  };
  return {
    async toMembers(delivery, log = ownLog): Promise<void> {
      await Promise.all(members().map(async (member) => deliverTo(member, delivery, log)));
    },
    replay: async (member): Promise<void> => run(member, ownLog),
    withdraw: (key): void => { pending.withdraw(key); },
    close: (): void => { timers.close(); },
  };
}
