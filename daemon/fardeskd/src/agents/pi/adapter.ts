// The pi coding agent as an adapter (ticket #153, PLAN-AGENT-ADAPTERS step AA-12): its chats are listed and read from the
// session files of the pi homes. Chats Fardesk starts itself (`agents.pi.rpc`) can also be written to; chats started in a
// terminal never can, and neither can any chat where the pi command does not answer `--version`. Off unless `agents.pi.enabled`
// is set (a hub older than 4.11.0 rejects an unknown agent id); `enabled` alone also turns on `rpc`.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { SHARED_SKILLS } from "../../skill/skillCopy.js";
import { finderOf, missingProgram, programVersion } from "../adapterKit.js";
import { READ_ONLY_CAPABILITIES } from "../chatFacts.js";
import { NO_OWNED_CHATS } from "../ownedView.js";
import type { ChatRunner } from "../ownedView.js";
import type { AgentAdapter, AgentHost, AgentRuntime, SessionSource } from "../types.js";
import { piConfigOf, piConfigSchema, piHomesOf, recentMsOf, rpcOf } from "./config.js";
import type { PiConfig } from "./config.js";
import { piDescriptor } from "./descriptor.js";
import { createLiveness } from "./liveness.js";
import { piProgram } from "./program.js";
import { createPiRpc } from "./rpc.js";
import type { PiChatLookup } from "./rpc.js";
import { createPiSessionSource } from "./source.js";

/** How often the process table is looked at for pi processes. */
const PROCESS_POLL_MS = 4000;
const NO_PIDS: ReadonlySet<number> = new Set();

function runtimeOf(host: AgentHost, config: PiConfig, version: string | null): AgentRuntime {
  const homes = piHomesOf(config);
  const holder: { source: SessionSource | null } = { source: null };
  const lookup: PiChatLookup = (sessionId) => {
    const file = holder.source?.record?.(sessionId)?.transcriptPath;
    const facts = holder.source?.find(sessionId);
    return file === null || file === undefined || facts === undefined ? undefined : { file, cwd: facts.cwd };
  };
  // asked before the runtime exists, so what pi can do here never changes while it runs
  const rpc: ChatRunner | null = rpcOf(config) && version !== null ? createPiRpc({ host, config, homes, lookup, env: process.env, programs: finderOf(host) }) : null;
  const liveness = createLiveness({ run: host.run, log: host.log, now: () => host.now(), ownedPids: () => rpc?.pids() ?? NO_PIDS, onChange: () => { host.sessions.refresh(); }, pollMs: PROCESS_POLL_MS });
  const source = createPiSessionSource({ store: host.source, homes, recentMs: recentMsOf(config), rpc: rpc !== null, liveness, owned: rpc?.view ?? NO_OWNED_CHATS, now: () => host.now() });
  holder.source = source;
  return {
    source,
    actions: rpc?.actions ?? {},
    // without the rpc mode (or without a pi that answers) Fardesk can only show pi chats: nothing is started or written, so neither is announced
    ...(rpc === null ? { capabilities: READ_ONLY_CAPABILITIES } : {}),
    machine: () => ({ version, homes: homes.map((home) => home.name), ...missingProgram(host, piProgram(config.binary), rpc === null && rpcOf(config)) }),
    close: async (): Promise<void> => { await rpc?.close(); },
  };
}

export const piAdapter: AgentAdapter = {
  descriptor: piDescriptor,
  sessionVariable: "PI_SESSION_ID",
  skillFolders: (_config, home) => (existsSync(join(home, ".pi")) ? [join(home, SHARED_SKILLS)] : []),
  configSchema: piConfigSchema,
  // pi has no legacy config keys and nothing to list without its own section: a bare store never lists pi chats.
  createSource: () => null,
  async create(host) {
    const config = piConfigOf(host.config);
    return config.enabled ? runtimeOf(host, config, await programVersion(host, piProgram(config.binary), "pi_version_unknown")) : null;
  },
};
