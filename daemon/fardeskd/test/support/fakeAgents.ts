// Agents the core has never heard of, for the tests of the agent-neutral runtime and services: real adapters over an
// in-memory source, nothing from a concrete agent.
import { z } from "zod";
import type { AgentAdapter, AgentActions, AgentRuntime, SessionSource } from "../../src/agents/types.js";
import { factsOf } from "./sessionFacts.js";

/** A source that lists these sessions and nothing else: what a new agent has to write first. */
export const sourceOf = (...ids: string[]): SessionSource => ({
  refresh: () => undefined,
  list: () => ids.map((id) => factsOf(id)),
  find: (id) => (ids.includes(id) ? factsOf(id) : undefined),
  activities: () => [],
  unreadable: () => 0,
  close: () => undefined,
});

export const adapterOf = (id: string, capabilities: AgentAdapter["descriptor"]["capabilities"], create: AgentAdapter["create"]): AgentAdapter => ({
  descriptor: { id, displayName: id, capabilities, readOnlyMessage: `${id} is read only` },
  sessionVariable: `${id.toUpperCase()}_CHAT_ID`,
  skillFolders: () => [],
  configSchema: z.looseObject({}),
  createSource: () => null,
  create,
});

/** A runtime over these sessions with these actions; `closed` records the order the runtimes are closed in. */
export const runningWith = (id: string, ids: string[], actions: AgentActions = {}, closed: string[] = []) => (): Promise<AgentRuntime> =>
  Promise.resolve({ source: sourceOf(...ids), actions, close: () => { closed.push(id); return Promise.resolve(); } });

/** What a careless adapter may throw: anything. */
export const NOT_AN_ERROR = "plain text" as unknown as Error;
