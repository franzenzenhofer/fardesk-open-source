// A paired device is bound to the Tailscale node it paired from (#108): the node's StableID plus its tags, never the
// user id (all tagged nodes share one). The master token counts only from this computer, its own node, or the hub's node:
// the node that holds the hub's address and is pinned as the hub (F14, `hubPin.ts`).
import { isLoopbackAddress } from "../config/tailnetAddress.js";
import { FardeskError } from "../core/errors.js";
import type { Logger } from "../core/log.js";
import { MASTER_HUB_PINNED_MESSAGE, UNREADABLE_PIN } from "./hubPin.js";
import type { HubPin } from "./hubPin.js";
import { plainAddress } from "./nodeIdentity.js";
import type { NodeIdentity, NodeInfo } from "./nodeIdentity.js";

export const DEVICE_MOVED_MESSAGE = "This device was paired from another Tailscale device. Pair again.";
export const MASTER_WRONG_NODE_MESSAGE = "the master token counts only from this computer or its hub";

export type NodeBinding = { stableId: string; tags: string[] };

/** A caller on this computer's loopback interface (reachable only from this computer; only test daemons listen there). */
export const LOOPBACK_NODE: NodeBinding = { stableId: "loopback", tags: [] };

export const bindingOf = (node: NodeInfo): NodeBinding => ({ stableId: node.stableId, tags: [...node.tags].sort() });

/** Both bindings carry sorted tags (`bindingOf`). */
export const sameNode = (a: NodeBinding, b: NodeBinding): boolean =>
  a.stableId === b.stableId && a.tags.length === b.tags.length && a.tags.every((tag, index) => tag === b.tags[index]);

export const isLoopbackCaller = (ip: string): boolean => isLoopbackAddress(plainAddress(ip));

export type CallerNodes = {
  /** The node a request comes from: 401 for an address outside the tailnet (or none), 503 when Tailscale does not answer. */
  nodeOf: (ip: string, fresh?: boolean) => Promise<NodeBinding>;
  /** Passes the master token's source: this computer, or the configured hub; else 401 `master_token_wrong_node`. */
  requireMasterSource: (ip: string, fresh?: boolean) => Promise<void>;
};

/**
 * Where the hub is: its tailnet address (`hubAddress`, null on a machine without a hub), the pin of its node (F14), and
 * what to say in the log when a node is pinned or refused.
 */
export type HubSource = { address: string | null; pin: HubPin; log: Pick<Logger, "info" | "warn"> };

/** `hub`: the caller is the hub; `other`: it is not; `pinned-elsewhere`: it holds the hub's address, but the pin names another node. */
type HubVerdict = "hub" | "other" | "pinned-elsewhere";

async function holdsHubAddress(identity: NodeIdentity, address: string, caller: NodeInfo, fresh: boolean): Promise<boolean> {
  try {
    return (await identity.resolve(address, fresh)).stableId === caller.stableId;
  } catch (error) {
    if (error instanceof FardeskError && error.code === "unauthorized") return false;
    throw error;
  }
}

/**
 * The hub is the node that holds the hub's address and is the pinned node (F14). With no pin for this address yet, the
 * first such call is trusted and pins its node (a running setup keeps working after an update).
 */
async function hubVerdict(identity: NodeIdentity, hub: HubSource, caller: NodeInfo, fresh: boolean): Promise<HubVerdict> {
  if (hub.address === null || !(await holdsHubAddress(identity, hub.address, caller, fresh))) return "other";
  const node = bindingOf(caller);
  const pinned = hub.pin.pinned(hub.address);
  if (pinned === null) {
    hub.pin.pin(hub.address, node);
    hub.log.info("hub_node_pinned", { stableId: node.stableId, tags: node.tags.join(","), path: hub.pin.path });
    return "hub";
  }
  if (pinned !== UNREADABLE_PIN && sameNode(pinned, node)) return "hub";
  hub.log.warn("hub_node_refused", { stableId: node.stableId, pinned: pinned.stableId, path: hub.pin.path });
  return "pinned-elsewhere";
}

export function createCallerNodes(identity: NodeIdentity, hub: HubSource): CallerNodes {
  return {
    async nodeOf(ip, fresh = false): Promise<NodeBinding> {
      return isLoopbackCaller(ip) ? LOOPBACK_NODE : bindingOf(await identity.resolve(ip, fresh));
    },
    async requireMasterSource(ip, fresh = false): Promise<void> {
      if (isLoopbackCaller(ip)) return;
      const caller = await identity.resolve(ip, fresh);
      if ((await identity.self(fresh)).stableId === caller.stableId) return;
      const verdict = await hubVerdict(identity, hub, caller, fresh);
      if (verdict === "hub") return;
      throw new FardeskError("master_token_wrong_node", verdict === "pinned-elsewhere" ? MASTER_HUB_PINNED_MESSAGE : MASTER_WRONG_NODE_MESSAGE);
    },
  };
}
