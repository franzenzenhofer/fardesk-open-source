// The agents of a test machine: a plain default agent plus the adapter under test, started, read once, and the services over them.
import type { Agents } from "../../src/agents/runtime.js";
import { startAgents } from "../../src/agents/runtime.js";
import type { AgentAdapter, AgentHost } from "../../src/agents/types.js";
import { agentServices } from "../../src/service/agentServices.js";
import { adapterOf, runningWith } from "./fakeAgents.js";

export type StartedMachine = { agents: Agents; services: ReturnType<typeof agentServices> };

/** `closers` gets the close of the started agents, for the test's afterEach. */
export async function startWithMain(host: AgentHost, adapter: AgentAdapter, closers: (() => Promise<void>)[]): Promise<StartedMachine> {
  const main = adapterOf("main", ["list", "read", "start"], runningWith("main", ["m1"]));
  const agents = await startAgents(host, [main, adapter]);
  closers.push(() => agents.close());
  for (const { runtime } of agents.started) runtime.source.refresh(true);
  return { agents, services: agentServices(agents, {} as never, { resolve: () => [] } as never) };
}
