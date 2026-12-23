// Keys the hub orders at a computer for somebody else: for a stand-in (another computer that takes over while the hub is
// away) at every computer, and for a phone at every stand-in. Each is a device token like any other: bound to one Tailscale
// node, listed among the paired devices and revoked there one by one. The hub's own keys never leave the hub.
import { z } from "zod";
import { FardeskError } from "../core/errors.js";
import type { Logger } from "../core/log.js";
import { KEY_PREFIX } from "./deviceRegistry.js";
import type { DeviceEntry, DeviceRegistry } from "./deviceRegistry.js";
import type { CallerNodes, NodeBinding } from "./nodeBinding.js";

/** `holder`: whose key it is, a device id of the hub or `standInHolder`; one key per holder. `name`: what the list of devices shows. */
export const nodeKeyRequestSchema = z.object({
  holder: z.string().min(1),
  name: z.string().min(1),
  node: z.object({ stableId: z.string().min(1), tags: z.array(z.string().min(1)) }),
});
export const nodeKeySchema = z.object({ token: z.string().min(1) });
export type NodeKeyRequest = z.infer<typeof nodeKeyRequestSchema>;
export type NodeKey = z.infer<typeof nodeKeySchema>;

const STAND_IN_PREFIX = "stand-in:";
export const standInHolder = (machine: string): string => `${STAND_IN_PREFIX}${machine}`;
const keptAs = (holder: string): string => `${KEY_PREFIX}${holder}`;

export type NodeKeys = {
  /** A key for `holder`, in place of the one it had. `forbidden` when that one was revoked on this computer: the owner's no stands. */
  issueNodeKey: (request: NodeKeyRequest) => NodeKey;
  /** The keys of these holders stop to count, and with them every device that was paired with one. */
  dropNodeKeys: (holders: readonly string[]) => void;
  /** The same for the keys of all phones: this computer is no stand-in any more. */
  dropPhoneKeys: () => void;
  /** The Tailscale node at an address, as a key is bound to it. */
  nodeAt: (address: string) => Promise<NodeBinding>;
  /** The order for a paired device of this computer: a key that counts from the same node. `invalid_request` for the master token, which has none. */
  orderFor: (deviceId: string) => NodeKeyRequest;
};

type Parts = { registry: DeviceRegistry; nodes: CallerNodes; retire: (entries: DeviceEntry[]) => void; closeSockets: (entries: DeviceEntry[]) => void; log: Logger };

export function createNodeKeys({ registry, nodes, retire, closeSockets, log }: Parts): NodeKeys {
  const drop = (isDropped: (keptAs: string) => boolean): void => {
    const dropped = registry.dropKeys(isDropped);
    if (dropped.length > 0) retire(dropped);
  };
  return {
    issueNodeKey({ holder, name, node }): NodeKey {
      const issued = registry.issueKey({ keptAs: keptAs(holder), name, node: { ...node, tags: node.tags.toSorted() } });
      if (issued === null) throw new FardeskError("forbidden", `the key of "${name}" was revoked on this computer`);
      if (issued.replaced !== null) closeSockets([issued.replaced]);
      log.info("node_key_issued", { holder });
      return { token: issued.token };
    },
    dropNodeKeys(holders): void {
      const names = holders.map(keptAs);
      drop((name) => names.includes(name));
    },
    dropPhoneKeys: (): void => { drop((name) => !name.startsWith(keptAs(STAND_IN_PREFIX))); },
    nodeAt: async (address) => nodes.nodeOf(address, true),
    orderFor(deviceId): NodeKeyRequest {
      const device = registry.entries().find((entry) => entry.id === deviceId);
      if (device === undefined) throw new FardeskError("invalid_request", "only a paired device can ask for keys of its own");
      return { holder: deviceId, name: device.name, node: { stableId: device.stableId, tags: device.tags } };
    },
  };
}
