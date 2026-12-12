// What the adapters of the agents Fardesk runs as its own chats (Codex, pi) do the same way: find and ask their
// program, refuse a start that cannot work, pick the home a chat runs in, and read the model the app chose.
import type { NewSessionRequest } from "../contract/schema.js";
import { FardeskError, errorMessage } from "../core/errors.js";
import { programs } from "./program.js";
import type { ProgramFinder, ProgramSpec } from "./program.js";
import type { AgentHost, AgentMachineInfo } from "./types.js";

/** The model value the app sends for "no model chosen": the agent then runs its own default. */
const DEFAULT_MODEL = "default";

/** The lookup of an agent's program (agents/program.ts): the host's, else the daemon's own. */
export const finderOf = (host: Pick<AgentHost, "options">): ProgramFinder => host.options.programs ?? programs;

/**
 * The version the program reports to `--version`, asked once before the runtime exists (so what the agent can do never
 * changes while it runs). Null when it is not found or does not answer: the agent is not installed here, which is fine
 * for reading its files; `event` names that case in the log.
 */
export async function programVersion(host: Pick<AgentHost, "options" | "run" | "log">, spec: ProgramSpec, event: string): Promise<string | null> {
  try {
    return (await host.run(await finderOf(host).find(spec), ["--version"])).trim() || null;
  } catch (error) {
    host.log.info(event, { error: errorMessage(error) });
    return null;
  }
}

/** Why the agent cannot start here, said only where its config wants it to start (`wanted`) and its program is not found. */
export function missingProgram(host: Pick<AgentHost, "options">, spec: ProgramSpec, wanted: boolean): Pick<AgentMachineInfo, "missing"> {
  if (!wanted) return {};
  const missing = finderOf(host).missing(spec);
  return missing === null ? {} : { missing };
}

/** Refuses a start these agents cannot make: in a terminal window, or without a first message. `label` names the agent ("Codex"). */
export function requireStartable(request: NewSessionRequest, label: string): void {
  if (request.terminal === true) throw new FardeskError("unsupported", `${label} chats are started by Fardesk, not in a terminal window`);
  if ((request.prompt ?? "").trim() === "") throw new FardeskError("invalid_request", `a ${label} chat starts with its first message: write one`);
}

/** The home named `name`, or the first one when no name is given; `invalid_request` names the homes this machine has. */
export function homeByName<H extends { name: string }>(homes: readonly H[], name: string | undefined, label: string): H {
  const home = name === undefined ? homes[0] : homes.find((candidate) => candidate.name === name);
  if (home === undefined) throw new FardeskError("invalid_request", `unknown ${label} home "${name ?? ""}": this machine has ${homes.map((candidate) => `"${candidate.name}"`).join(", ")}`);
  return home;
}

/** The model a chat is started with: null for none chosen (null or "default"), else the app's choice. */
export const modelOverride = (model: string | null): string | null => (model === null || model === DEFAULT_MODEL ? null : model);
