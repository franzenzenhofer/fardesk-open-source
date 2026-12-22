// A command an agent runs inside its own sandbox may have no network: then it cannot say anything about the daemon.
import { AGENT_ADAPTERS } from "../agents/registry.js";

/** Why this command cannot reach the daemon, with the way out, for each agent that names its sandbox in the environment. */
export const blockedNotes = (env: NodeJS.ProcessEnv): string[] => AGENT_ADAPTERS.flatMap((adapter) => adapter.blockedNetwork?.(env) ?? []);
