// The owner's computers and their chats as the Coordinator knows them without asking anybody: the hub's live lists.
import type { SessionSummary } from "../contract/schema.js";
import { FardeskError } from "../core/errors.js";
import { cleanForTitle, truncate } from "../feed/text.js";
import { describeMachine, resolveMachineName } from "../service/machineNames.js";
import type { KnownMachine } from "../service/machineNames.js";

export type FleetMachine = Pick<KnownMachine, "name" | "displayName"> & { online: boolean; sessions: readonly SessionSummary[] };
/** The computer the Coordinator runs on comes first (service/coordinate.ts). */
export type Fleet = () => readonly FleetMachine[];
/** A chat and the configured name of its computer. */
export type Chat = { machine: string; session: SessionSummary };

const TITLE_CHARS = 60;
export const titleOf = ({ label, title }: Pick<SessionSummary, "label" | "title">): string => truncate(cleanForTitle(label.name ?? title), TITLE_CHARS);

/** A link that opens the chat in the app with one tap (AppLink.swift reads it). */
export const chatLink = (machine: string, sessionId: string, title: string): string =>
  `[${title.replaceAll(/[[\]]/g, "")}](fardesk://chat/${encodeURIComponent(machine)}/${encodeURIComponent(sessionId)})`;

/** The computer the model means by its configured or its shown name. */
export function machineIn(fleet: readonly FleetMachine[], wanted: string): FleetMachine {
  const name = fleet.find((machine) => describeMachine(machine) === wanted.trim())?.name ?? resolveMachineName(wanted, fleet);
  const found = fleet.find((machine) => machine.name === name);
  if (found === undefined) throw new FardeskError("not_found", `unknown machine ${wanted}; known machines: ${fleet.map(describeMachine).join(", ")}`);
  return found;
}
