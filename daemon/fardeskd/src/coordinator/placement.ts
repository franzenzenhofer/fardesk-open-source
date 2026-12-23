// Where the Coordinator runs (owner, 2026-12-02: "there always will be one! If there is just one machine, then it is on
// that machine"). One rule for the whole daemon: what /v1/machine reports, whether POST /v1/coordinator works, and the
// naming of chats all ask it.
import type { Config } from "../config/config.js";

export type PlacementConfig = {
  coordinator: Pick<Config["coordinator"], "enabled" | "nameChats">;
  hub: Pick<Config["hub"], "enabled">;
  hubAddress: string | null;
};

/**
 * "here": this machine runs the Coordinator: it is the hub, or it has no hub (one computer, or computers not joined to a
 * hub). "hub": a member; its hub runs the one Coordinator, also when this config says `enabled: true`. "off": turned off
 * on purpose with `coordinator.enabled: false`, which always wins.
 */
export type CoordinatorPlace = "here" | "hub" | "off";

export function coordinatorPlace({ coordinator, hub, hubAddress }: PlacementConfig): CoordinatorPlace {
  if (coordinator.enabled === false) return "off";
  if (hub.enabled || hubAddress === null) return "here";
  return "hub";
}

export function coordinatorRunsHere(config: PlacementConfig): boolean {
  return coordinatorPlace(config) === "here";
}

/**
 * The naming of chats costs small model calls in the background, so it runs only where the Coordinator runs and the
 * config turned it on on purpose (`enabled: true`), as before the Coordinator was there by default.
 */
export function namesChats(config: PlacementConfig): boolean {
  return coordinatorRunsHere(config) && config.coordinator.enabled === true && config.coordinator.nameChats;
}

const REFUSALS: Record<Exclude<CoordinatorPlace, "here">, string> = {
  off: "the Coordinator is turned off on this machine (coordinator.enabled is false in config.json): remove that line or set it to true, and restart fardeskd",
  hub: "this machine belongs to a hub (hubAddress in config.json): the one Coordinator runs on the hub, ask it there",
};

/** What `POST /v1/coordinator` answers where the Coordinator does not run. */
export function coordinatorRefusal(place: CoordinatorPlace): string {
  return REFUSALS[place === "here" ? "off" : place];
}
