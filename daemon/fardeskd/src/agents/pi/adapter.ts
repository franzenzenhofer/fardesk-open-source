// The pi coding agent as an adapter (ticket #153, PLAN-AGENT-ADAPTERS step AA-12): its chats are listed and read from the
// session files of the pi homes. Chats Fardesk starts itself (`agents.pi.rpc`) can also be written to; chats started in a
// terminal never can, and neither can any chat where the pi command does not answer `--version`. Off unless `agents.pi.enabled`
// is set (a hub older than 4.11.0 rejects an unknown agent id); `enabled` alone also turns on `rpc`.
import { READ_ONLY_CAPABILITIES } from "../chatFacts.js";
import { programs } from "../program.js";
import type { ProgramFinder } from "../program.js";
import type { AgentAdapter, AgentHost, AgentMachineInfo, AgentRuntime, SessionSource } from "../types.js";
import { piConfigOf, piConfigSchema, piHomesOf, recentMsOf, rpcOf } from "./config.js";
import type { PiConfig } from "./config.js";
import { piDescriptor } from "./descriptor.js";
import { createLiveness } from "./liveness.js";
import { piProgram } from "./program.js";
import { createPiRpc } from "./rpc.js";
import type { ChatLookup, PiRpc } from "./rpc.js";
import { NO_OWNED_CHATS, createPiSessionSource } from "./source.js";


/** How often the process table is looked at for pi processes. */
const PROCESS_POLL_MS = 4000;
const NO_PIDS: ReadonlySet<number> = new Set();

/** The lookup of the pi program (agents/program.ts): the host's, else the daemon's own. */
const piFinder = (host: Pick<AgentHost, "options">): ProgramFinder => host.options.programs ?? programs;

/** The version pi reports, asked once; null when it is not found or does not answer (pi is not installed here, which is fine for reading its files). */
async function versionOf(host: AgentHost, config: PiConfig): Promise<string | null> {
  try {
    return (await host.run(await piFinder(host).find(piProgram(config.binary)), ["--version"])).trim() || null;
  } catch (error) {
    host.log.info("pi_version_unknown", { error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

/** Why pi cannot start here, said only where the rpc mode wants it and its program is not found. */
function missingOf(host: AgentHost, config: PiConfig, rpc: PiRpc | null): Pick<AgentMachineInfo, "missing"> {
  if (rpc !== null || !rpcOf(config)) return {};
  const missing = piFinder(host).missing(piProgram(config.binary));
  return missing === null ? {} : { missing };
}

function runtimeOf(host: AgentHost, config: PiConfig, version: string | null): AgentRuntime {
  const homes = piHomesOf(config);
  const holder: { source: SessionSource | null } = { source: null };
  const lookup: ChatLookup = (sessionId) => {
    const file = holder.source?.record?.(sessionId)?.transcriptPath;
    const facts = holder.source?.find(sessionId);
    return file === null || file === undefined || facts === undefined ? undefined : { file, cwd: facts.cwd };
  };
  // asked before the runtime exists, so what pi can do here never changes while it runs
  const rpc: PiRpc | null = rpcOf(config) && version !== null ? createPiRpc({ host, config, homes, lookup, env: process.env, programs: piFinder(host) }) : null;
  const liveness = createLiveness({ run: host.run, log: host.log, now: () => host.now(), ownedPids: () => rpc?.pids() ?? NO_PIDS, onChange: () => { host.sessions.refresh(); }, pollMs: PROCESS_POLL_MS });
  const source = createPiSessionSource({ store: host.source, homes, recentMs: recentMsOf(config), rpc: rpc !== null, liveness, owned: rpc?.view ?? NO_OWNED_CHATS, now: () => host.now() });
  holder.source = source;
  return {
    source,
    actions: rpc?.actions ?? {},
    // without the rpc mode (or without a pi that answers) Fardesk can only show pi chats: nothing is started or written, so neither is announced
    ...(rpc === null ? { capabilities: READ_ONLY_CAPABILITIES } : {}),
    machine: () => ({ version, homes: homes.map((home) => home.name), ...missingOf(host, config, rpc) }),
    close: async (): Promise<void> => { await rpc?.close(); },
  };
}

export const piAdapter: AgentAdapter = {
  descriptor: piDescriptor,
  configSchema: piConfigSchema,
  // pi has no legacy config keys and nothing to list without its own section: a bare store never lists pi chats.
  createSource: () => null,
  async create(host) {
    const config = piConfigOf(host.config);
    return config.enabled ? runtimeOf(host, config, await versionOf(host, config)) : null;
  },
};
