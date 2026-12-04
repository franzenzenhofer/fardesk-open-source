// Two machines never share a name: a display name may not equal (trimmed, case-insensitive) another machine's
// configured name or display name. The hub knows every machine and checks first; a stand-alone daemon checks its peers.
import { FardeskError } from "../core/errors.js";

/** A coding agent of a machine: its id, its name and what it can do there. */
export type KnownAgent = { id: string; name: string; can: string[] };

export type KnownMachine = { name: string; displayName?: string | undefined; agents?: readonly KnownAgent[] | undefined };

const key = (text: string): string => text.trim().toLowerCase();

/** Throws `conflict` when `candidate` is already the name or display name of a machine other than `self` (a configured name). */
export function assertNameFree(candidate: string, self: string, machines: readonly KnownMachine[]): void {
  const wanted = key(candidate);
  for (const machine of machines) {
    if (machine.name === self) continue;
    if (key(machine.name) === wanted || (machine.displayName !== undefined && key(machine.displayName) === wanted)) {
      throw new FardeskError("conflict", `another machine is already called "${candidate.trim()}": every machine needs its own name`);
    }
  }
}

/** The machine as people and the coordinator name it: "<display name> (<configured name>)", or the configured name alone. */
export function describeMachine(machine: KnownMachine): string {
  return machine.displayName === undefined || machine.displayName === machine.name ? machine.name : `${machine.displayName} (${machine.name})`;
}

/** The configured name of the machine a person or the coordinator means by `wanted`: a configured name first, then a display name; null when none (or two) match. */
export function resolveMachineName(wanted: string, machines: readonly KnownMachine[]): string | null {
  const exact = machines.find((machine) => machine.name === wanted);
  if (exact !== undefined) return exact.name;
  const lowered = key(wanted);
  const matches = machines.filter((machine) => key(machine.name) === lowered || (machine.displayName !== undefined && key(machine.displayName) === lowered));
  const only = matches[0];
  return matches.length === 1 && only !== undefined ? only.name : null;
}
