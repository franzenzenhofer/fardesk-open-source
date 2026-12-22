// What a hub tells a member (and `fardeskd network`) about its computers. Not part of the app contract: only daemons and
// the command line of this package read it. Read tolerantly (VERSIONING.md): system and reason are plain strings, so a
// newer hub that knows one more value does not make the whole list unreadable on an older member.
import { z } from "zod";

/** Asked by a member with its own master token; the route judges address and token itself (hub/memberAdmission.ts). */
export const MEMBER_NETWORK_PATH = "/v1/hub/member-network";

export const networkMachineSchema = z.object({
  name: z.string().min(1),
  displayName: z.string().optional(),
  hub: z.boolean(),
  online: z.boolean(),
  /** Why it is offline, in a plain sentence; null while it is online. */
  problem: z.string().nullable(),
  reason: z.string().optional(),
  lastSeen: z.string().nullable(),
  sessions: z.number(),
  waiting: z.number(),
  working: z.number(),
  os: z.string().optional(),
  distro: z.string().optional(),
  /** The tailnet address of its daemon; null when it is not known. */
  address: z.string().nullable().default(null),
});
export const hubNetworkSchema = z.object({ hub: z.string().min(1), checkedAt: z.string(), machines: z.array(networkMachineSchema) });

export type NetworkMachine = z.infer<typeof networkMachineSchema>;
export type HubNetwork = z.infer<typeof hubNetworkSchema>;

/** The hub's state with the tailnet address of every computer. `ownAddress`: the hub's own. Parsing drops the technical detail. */
export function networkOf(state: unknown, peers: readonly { name: string; url: string }[], ownAddress: string): HubNetwork {
  const known = new Map(peers.map((peer) => [peer.name, new URL(peer.url).hostname]));
  const network = hubNetworkSchema.parse(state);
  return { ...network, machines: network.machines.map((machine) => ({ ...machine, address: machine.hub ? ownAddress : (known.get(machine.name) ?? null) })) };
}
