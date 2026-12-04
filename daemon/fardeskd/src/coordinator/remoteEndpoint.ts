// A peer daemon as a coordinator endpoint: its sessions (remote.ts), its self-update (remoteUpdate.ts) and its display name.
import type { Peer } from "../contract/schema.js";
import { createSessionEndpoint, machineFactsSchema, request } from "./remote.js";
import { updateCalls } from "./remoteUpdate.js";
import type { MachineEndpoint } from "./types.js";

export function createRemoteEndpoint(peer: Peer, token: string): MachineEndpoint {
  const renameMachine: MachineEndpoint["renameMachine"] = async (name) =>
    request(peer, token, { method: "POST", path: "/v1/machine/name", body: { name } }, machineFactsSchema);
  return { ...createSessionEndpoint(peer, token), ...updateCalls(peer, token), renameMachine };
}
