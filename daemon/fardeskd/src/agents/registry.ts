// Every agent Fardesk knows. Adding an agent: its folder under src/agents/<id>/ plus one line here.
import { claudeAdapter } from "./claude/adapter.js";
import { codexAdapter } from "./codex/adapter.js";
import { piAdapter } from "./pi/adapter.js";
import { FardeskError } from "../core/errors.js";
import type { AgentAdapter, AgentDescriptor } from "./types.js";

/** The first entry is the default agent for `start` while several agents can start (D2: Claude). */
export const AGENT_ADAPTERS: readonly AgentAdapter[] = [claudeAdapter, codexAdapter, piAdapter];

export const AGENT_DESCRIPTORS: readonly AgentDescriptor[] = AGENT_ADAPTERS.map((adapter) => adapter.descriptor);

export const descriptorOf = (agentId: string): AgentDescriptor | undefined => AGENT_DESCRIPTORS.find((descriptor) => descriptor.id === agentId);

/** The agent a new session starts with: the named one, else the first that can start (D2: Claude). Refuses an unknown agent and one that cannot start. */
export function agentForStart(agentId: string | undefined, agents: readonly AgentDescriptor[] = AGENT_DESCRIPTORS): AgentDescriptor {
  const chosen = agentId === undefined ? agents.find((descriptor) => descriptor.capabilities.includes("start")) : agents.find((descriptor) => descriptor.id === agentId);
  if (chosen === undefined) throw new FardeskError("invalid_request", agentId === undefined ? "no agent on this machine can start a session" : `unknown agent "${agentId}": this machine has ${agents.map((descriptor) => `"${descriptor.id}"`).join(", ")}`);
  if (!chosen.capabilities.includes("start")) throw new FardeskError("unsupported", chosen.readOnlyMessage);
  return chosen;
}
