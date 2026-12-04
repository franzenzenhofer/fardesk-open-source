// One way for the hub to tell every member something (a device registered, a device revoked). What a member could not
// take - it is offline, the call failed, it answered with a server error - is kept for that member and sent again when
// its monitor turns online. A member that refuses for good (a 4xx: too old for the route, not allowed) is logged and the
// delivery is dropped: sending it again would be refused again.
import { PEER_REQUEST_TIMEOUT_MS } from "../core/time.js";
import type { Logger } from "../core/log.js";
import type { PeerMonitor } from "./monitor.js";
import { MAX_PENDING_PER_MEMBER } from "./pendingDeliveries.js";
import type { Delivery, PendingDeliveries } from "./pendingDeliveries.js";
import { isNoAnswer } from "./presence.js";

const HTTP_SERVER_ERROR = 500;
export const KEPT_DELIVERED = "hub_kept_delivered";

export type FanOut = {
  /** Sends `delivery` to every member except the hub itself, all at once; what cannot be delivered now is kept for later. Problems go to `log` (the hub's own by default). */
  toMembers(delivery: Delivery, log?: Logger): Promise<void>;
  /** Sends what is kept for `member`, oldest first, until one cannot be delivered. */
  replay(member: string): Promise<void>;
};

export type FanOutParts = {
  /** The members the hub serves, without itself. */
  members: () => string[];
  peer: (name: string) => PeerMonitor | undefined;
  pending: PendingDeliveries;
  log: Logger;
};

type Outcome = "delivered" | "retry";

// A member that is away (asleep, off the tailnet) is a normal state the monitor already logs once: info. A member that
// answered badly is a warning.
async function attempt(peer: PeerMonitor, delivery: Delivery, log: Logger): Promise<Outcome> {
  const fields = (reason: string): { peer: string; reason: string } => ({ peer: peer.name, reason });
  if (!peer.status().online) {
    log.info(delivery.label, fields("offline, kept for later"));
    return "retry";
  }
  try {
    const body = new TextEncoder().encode(delivery.body).buffer;
    const response = await peer.call({ method: "POST", path: delivery.path, headers: delivery.headers, body, timeoutMs: PEER_REQUEST_TIMEOUT_MS });
    if (response.ok) return "delivered";
    log.warn(delivery.label, fields(`HTTP ${response.status}`));
    return response.status >= HTTP_SERVER_ERROR ? "retry" : "delivered";
  } catch (error) {
    if (isNoAnswer(error)) log.info(delivery.label, fields(`${String(error)}, kept for later`));
    else log.warn(delivery.label, fields(`${String(error)}, kept for later`));
    return "retry";
  }
}

/** Sends what is kept for the member, oldest first, until one cannot be delivered. */
async function replayKept(monitor: PeerMonitor, pending: PendingDeliveries, log: Logger): Promise<void> {
  for (const delivery of pending.list(monitor.name)) {
    if (await attempt(monitor, delivery, log) === "retry") return;
    pending.remove(monitor.name, delivery.key);
    log.info(KEPT_DELIVERED, { peer: monitor.name, label: delivery.label });
  }
}

export function createFanOut({ members, peer, pending, log: ownLog }: FanOutParts): FanOut {
  const replaying = new Set<string>();
  const deliverTo = async (member: string, delivery: Delivery, log: Logger): Promise<void> => {
    const monitor = peer(member);
    if (monitor === undefined) return;
    if (await attempt(monitor, delivery, log) === "delivered") {
      pending.remove(member, delivery.key);
      return;
    }
    const dropped = pending.add(member, delivery);
    if (dropped > 0) log.warn(delivery.label, { peer: member, reason: `more than ${MAX_PENDING_PER_MEMBER} kept, dropped the oldest ${dropped}` });
  };
  return {
    async toMembers(delivery, log = ownLog): Promise<void> {
      await Promise.all(members().map(async (member) => deliverTo(member, delivery, log)));
    },
    async replay(member): Promise<void> {
      const monitor = peer(member);
      if (monitor === undefined || replaying.has(member)) return;
      replaying.add(member);
      try {
        await replayKept(monitor, pending, ownLog);
      } finally {
        replaying.delete(member);
      }
    },
  };
}
