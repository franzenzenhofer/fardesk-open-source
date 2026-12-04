// What the machine reports about its coding agents: `Machine.agents` (data the app presents without code of its own)
// and the older fields that describe the first agent (`claudeVersion`, `homes`, `ghosttyAutomation`) plus the features
// the agents add.
import type { AgentInfo, GhosttyAutomation } from "../contract/schema.js";
import type { StartedAgent } from "./runtime.js";
import type { AgentDescriptor, AgentMachineInfo, Capability } from "./types.js";

export type MachineAgentFacts = {
  /** The version of the first agent that knows one: the field older apps read as the Claude Code version. */
  claudeVersion: string | null;
  /** The homes of the first agent. */
  homes: string[];
  ghosttyAutomation: GhosttyAutomation;
  /** The features the agents add to the daemon's own. */
  features: string[];
  agents: AgentInfo[];
};

const NO_INFO: AgentMachineInfo = { version: null, homes: [] };

/** What needs the agent's program to run: while it is missing, the machine does not offer these (the app offers a new chat only to an agent with "start"). */
export const PROGRAM_CAPABILITIES: readonly Capability[] = ["start", "resume", "takeover", "fork", "open-terminal"];

/** The capabilities as the machine offers them now: without the program, nothing that would have to start it. */
const offered = (capabilities: readonly Capability[], missing: string | undefined): Capability[] =>
  capabilities.filter((capability) => missing === undefined || !PROGRAM_CAPABILITIES.includes(capability));

function infoOf(descriptor: AgentDescriptor, { version, homes, missing }: AgentMachineInfo): AgentInfo {
  const { id, displayName, capabilities, resumeCommand, symbol } = descriptor;
  return {
    id, displayName, capabilities: offered(capabilities, missing), version, homes: [...homes],
    ...(resumeCommand === undefined ? {} : { resumeCommand }), ...(symbol === undefined ? {} : { symbol }), ...(missing === undefined ? {} : { unavailable: missing }),
  };
}

/** The machine's view of the agents that run on it, in registry order; the first one is the default agent. */
export function machineAgentFacts(started: readonly StartedAgent[]): MachineAgentFacts {
  const reported = started.map((agent) => ({ descriptor: agent.descriptor, info: agent.runtime.machine?.() ?? NO_INFO }));
  const infos = reported.map(({ info }) => info);
  const [first] = infos;
  return {
    claudeVersion: first?.version ?? null,
    homes: [...(first?.homes ?? [])],
    ghosttyAutomation: infos.find((info) => info.ghosttyAutomation !== undefined)?.ghosttyAutomation ?? "unknown",
    features: [...new Set(infos.flatMap((info) => info.features ?? []))],
    agents: reported.map(({ descriptor, info }) => infoOf(descriptor, info)),
  };
}
