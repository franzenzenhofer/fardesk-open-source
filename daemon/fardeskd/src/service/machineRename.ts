// Renames this machine's display name (POST /v1/machine/name). A stand-alone daemon knows only its configured peers;
// behind a hub the hub has already checked every machine before the request arrives here.
import type { Config } from "../config/config.js";
import type { Machine } from "../contract/schema.js";
import { assertNameFree } from "./machineNames.js";
import type { KnownMachine } from "./machineNames.js";
import { normalizeDisplayName } from "./machineLabelStore.js";
import type { MachineLabelStore } from "./machineLabelStore.js";

type Rename = { config: Config; store: MachineLabelStore; read: () => Machine; announce: () => void };

/** The `displayName` key of `GET /v1/machine`: present only while the machine has one. */
export const displayNameField = (store: MachineLabelStore): { displayName?: string } => {
  const name = store.displayName();
  return name === null ? {} : { displayName: name };
};

/** The display name to store (null: back to the configured name), checked against the other machines; `conflict` when one of them already has it. */
export function checkedDisplayName(raw: string | null, self: string, machines: readonly KnownMachine[]): string | null {
  const next = normalizeDisplayName(raw);
  if (next !== null) assertNameFree(next, self, machines);
  return next;
}

export function createMachineRename({ config, store, read, announce }: Rename): (name: string | null) => Machine {
  return (name) => {
    store.set(checkedDisplayName(name, config.name, config.peers));
    announce();
    return read();
  };
}
