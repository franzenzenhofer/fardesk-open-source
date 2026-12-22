// The agent-neutral runtime of the core (PLAN-AGENT-ADAPTERS): starts every adapter on this machine, maps a session id
// to the agent that owns it, and puts the capability gate in front of the service actions. Nothing here names an agent.
import type { Services } from "../service/types.js";
import type { ACTION_CAPABILITY } from "./capabilities.js";
import { FardeskError, errorMessage } from "../core/errors.js";
import { gate } from "./gate.js";
import { AGENT_ADAPTERS, agentForStart } from "./registry.js";
import type { AgentAdapter, AgentDescriptor, AgentHost, AgentHostRuntime, AgentRuntime, AgentSource, ModelAsk } from "./types.js";

/** An agent that runs on this machine. */
export type StartedAgent = { descriptor: AgentDescriptor; runtime: AgentRuntime };

type Gated = Pick<Services, keyof typeof ACTION_CAPABILITY>;

export type Agents = {
  /** In registry order: the first one that can start is the default agent for `start` (D2). */
  started: readonly StartedAgent[];
  sources(): AgentSource[];
  /** The agent whose source lists the session; `conflict` when more than one does: none of them may act on it. */
  owner(sessionId: string): StartedAgent | undefined;
  /** The agent a new session starts with: the named one, else the first that can start. */
  forStart(agentId: string | undefined): StartedAgent;
  /** What a coordinator or the housekeeping runs on: the first agent that can run chats with tools of Fardesk's own. */
  host(): AgentHostRuntime | undefined;
  /** The model call of that host agent for small jobs like naming a chat; null when no agent here has one. */
  ask(): ModelAsk | null;
  /** `services` with every guarded action behind the capability check of the session's agent. */
  gate<T extends Gated>(services: T): T;
  close(): Promise<void>;
};

/** The descriptor as this machine runs the agent: its capabilities narrowed to what the runtime says it can do here. */
function configuredDescriptor(descriptor: AgentDescriptor, runtime: AgentRuntime): AgentDescriptor {
  const readOnlyMessage = runtime.readOnlyMessage ?? descriptor.readOnlyMessage;
  if (runtime.capabilities === undefined) return readOnlyMessage === descriptor.readOnlyMessage ? descriptor : { ...descriptor, readOnlyMessage };
  const allowed = new Set(runtime.capabilities);
  return { ...descriptor, capabilities: descriptor.capabilities.filter((capability) => allowed.has(capability)), readOnlyMessage };
}

async function startOne(host: AgentHost, adapter: AgentAdapter): Promise<StartedAgent[]> {
  const runtime = await adapter.create(host);
  return runtime === null ? [] : [{ descriptor: configuredDescriptor(adapter.descriptor, runtime), runtime }];
}

/** Closes what was started, in reverse order; one that fails to close is logged, the others are still closed. */
async function closeAll(started: readonly StartedAgent[], host: AgentHost): Promise<void> {
  for (const agent of started.toReversed()) {
    await agent.runtime.close().catch((error: unknown) => {
      host.log.error("agent_close_failed", { agent: agent.descriptor.id, error: errorMessage(error) });
    });
  }
}

/** The default agent: the first adapter that can start a session (D2: Claude). It is the one agent the daemon cannot run without. */
const defaultAdapterOf = (adapters: readonly AgentAdapter[]): AgentAdapter | undefined => adapters.find((adapter) => adapter.descriptor.capabilities.includes("start")) ?? adapters[0];

/** An optional agent that fails to start is logged and skipped: one broken plug-in never stops the daemon. */
async function startOptional(host: AgentHost, adapter: AgentAdapter): Promise<StartedAgent[]> {
  try {
    return await startOne(host, adapter);
  } catch (error) {
    host.log.error("agent_start_failed", { agent: adapter.descriptor.id, error: errorMessage(error) });
    return [];
  }
}

function ownerOf(started: readonly StartedAgent[], sessionId: string): StartedAgent | undefined {
  const owners = started.filter((agent) => agent.runtime.source.find(sessionId) !== undefined);
  if (owners.length > 1) {
    const names = owners.map((agent) => agent.descriptor.displayName).join(", ");
    throw new FardeskError("conflict", `Two agents on this computer list this chat (${names}), so Fardesk does not act on it. Remove one of the two copies at the computer.`);
  }
  return owners[0];
}

/** Creates the runtime of every adapter. One that finds nothing here (null) is skipped. The default agent failing (a config that cannot work) stops the start: what was built is closed and the error reaches the caller, never a daemon that runs without the agent it was set up for. Any other agent that fails is logged (`agent_start_failed`) and skipped. */
export async function startAgents(host: AgentHost, adapters: readonly AgentAdapter[] = AGENT_ADAPTERS): Promise<Agents> {
  const main = defaultAdapterOf(adapters);
  // side by side, kept in registry order: an adapter asks its program's version (up to the command deadline) before
  // its runtime exists, and one that hangs must not hold up the others and the daemon's start once more each
  const results = await Promise.allSettled(adapters.map(async (adapter) => (adapter === main ? startOne(host, adapter) : startOptional(host, adapter))));
  const started = results.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
  const failed = results.find((result) => result.status === "rejected");
  if (failed !== undefined) {
    await closeAll(started, host);
    throw failed.reason;
  }
  const hostRuntime = (): AgentHostRuntime | undefined => started.find((agent) => agent.runtime.host !== undefined)?.runtime.host;
  const owner = (sessionId: string): StartedAgent | undefined => ownerOf(started, sessionId);
  return {
    started,
    sources: () => started.map((agent) => ({ agent: agent.descriptor.id, source: agent.runtime.source })),
    owner,
    host: hostRuntime,
    ask: () => hostRuntime()?.ask ?? null,
    forStart(agentId): StartedAgent {
      const descriptor = agentForStart(agentId, started.map((agent) => agent.descriptor));
      return started.find((agent) => agent.descriptor === descriptor) as StartedAgent;
    },
    gate: (services) => gate(services, (sessionId) => owner(sessionId)?.descriptor.id, (agentId) => started.find((agent) => agent.descriptor.id === agentId)?.descriptor),
    close: async (): Promise<void> => closeAll(started, host),
  };
}
