// POST /m/<machine>/v1/machine/name: the hub knows every machine, so it refuses a display name that another machine
// already has (as configured name or display name) before the request reaches the machine itself, and it takes the
// machine's answer into its cache at once, so the next check never works with the old name.
import { machineNameRequestSchema } from "../contract/machineName.js";
import { peerMachineSchema } from "./tolerantPeer.js";
import { assertNameFree } from "../service/machineNames.js";
import { normalizeDisplayName } from "../service/machineLabelStore.js";
import type { Hub } from "./hub.js";
import type { PeerMonitor } from "./monitor.js";

export const RENAME_PATH = "/v1/machine/name";

function nameOf(body: Uint8Array | undefined): string | null {
  if (body === undefined) return null;
  try {
    const parsed = machineNameRequestSchema.safeParse(JSON.parse(new TextDecoder().decode(body)));
    return parsed.success ? normalizeDisplayName(parsed.data.name) : null;
  } catch {
    return null;
  }
}

/** Throws `conflict` when the new name belongs to another machine. A body the machine cannot read is left to the machine to refuse. */
export function checkMachineRename(hub: Hub, machine: string, body: Uint8Array | undefined): void {
  const name = nameOf(body);
  if (name !== null) assertNameFree(name, machine, hub.state().machines);
}

/** The peer's answer to a rename is its new machine facts: the hub keeps them. Any other answer passes through untouched. */
export async function rememberRenamed(peer: PeerMonitor, response: Response): Promise<Response> {
  if (!response.ok) return response;
  const facts = peerMachineSchema.safeParse(await response.clone().json().catch(() => null));
  if (facts.success) peer.cache.setMachine(facts.data);
  return response;
}
