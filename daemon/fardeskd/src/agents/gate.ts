// The hard gate between a service action and an agent: an action whose capability the session's agent does not have is
// refused with `unsupported` and the agent's own message, before anything else runs (also before a lookup of the
// session). What only writes Fardesk's own state (mute, hide, label, image) is not in the table and never gated.
import { FardeskError } from "../core/errors.js";
import type { Services } from "../service/types.js";
import { ACTION_CAPABILITY } from "./capabilities.js";
import { descriptorOf } from "./registry.js";
import type { AgentDescriptor, Capability } from "./types.js";

type GatedAction = keyof typeof ACTION_CAPABILITY;
type Gated = Pick<Services, GatedAction>;
type Action = (sessionId: string, ...rest: never[]) => unknown;

/** The id of the agent that owns a session; undefined for a session nobody knows (its own action then answers `not_found`). */
export type AgentOf = (sessionId: string) => string | undefined;

/** The descriptor of an agent id (default: every agent the registry knows). */
export type DescriptorOf = (agentId: string) => AgentDescriptor | undefined;

function guard(action: Action, capability: Capability, agentOf: AgentOf, lookup: DescriptorOf): Action {
  return (sessionId, ...rest) => {
    const descriptor = lookup(agentOf(sessionId) ?? "");
    if (descriptor !== undefined && !descriptor.capabilities.includes(capability)) throw new FardeskError("unsupported", descriptor.readOnlyMessage);
    return action(sessionId, ...rest);
  };
}

/** `services` with every action of `ACTION_CAPABILITY` behind its capability check. */
export function gate<T extends Gated>(services: T, agentOf: AgentOf, lookup: DescriptorOf = descriptorOf): T {
  const actions = Object.keys(ACTION_CAPABILITY) as GatedAction[];
  const guarded = Object.fromEntries(actions.map((name) => [name, guard(services[name], ACTION_CAPABILITY[name], agentOf, lookup)]));
  return { ...services, ...guarded };
}
