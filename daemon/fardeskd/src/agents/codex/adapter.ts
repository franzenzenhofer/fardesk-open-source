// The Codex adapter: its chats are listed and read from the Codex homes. Where the Codex command answers `--version` and
// `codex.start` is on, chats Fardesk runs itself (`codex exec`, one process per turn) can also be started and written to;
// a chat that a terminal holds never can. With `codex.appServer` on and a recorded Codex version, those turns run through
// `codex app-server` and Codex's approvals and questions go to the phone. Everything else stays read only, as before.
import { z } from "zod";
import { homeNames } from "../../config/claudeHomes.js";
import { READ_ONLY_CAPABILITIES } from "../chatFacts.js";
import { programs } from "../program.js";
import type { ProgramFinder } from "../program.js";
import type { AgentAdapter, AgentHost, AgentMachineInfo, AgentRuntime, Capability, SessionSource } from "../types.js";
import { APP_SERVER_VERSIONS, appServerVersionOf } from "./appServerVersions.js";
import { codexConfigOf } from "./config.js";
import type { CodexSettings } from "./config.js";
import { CODEX_HELD_MESSAGE, codexDescriptor } from "./descriptor.js";
import { CODEX_APPROVALS_FEATURE } from "./launch.js";
import type { AppServerDeps } from "./launch.js";
import { NO_OWNED_CHATS } from "./owned.js";
import { codexProgram } from "./program.js";
import { createCodexRuns } from "./runs.js";
import type { ChatLookup, CodexRuns } from "./runs.js";
import { createCodexSessionSource } from "./source.js";

/** The lookup of the Codex program (agents/program.ts): the host's, else the daemon's own. */
export const codexFinder = (host: Pick<AgentHost, "options">): ProgramFinder => host.options.programs ?? programs;

/** The version Codex reports, asked once before the runtime exists (so what it can do never changes while it runs); null when it is not found or does not answer (Codex is not installed here, which is fine for reading its files). */
async function versionOf(host: AgentHost, settings: CodexSettings): Promise<string | null> {
  try {
    return (await host.run(await codexFinder(host).find(codexProgram(settings.binary)), ["--version"])).trim() || null;
  } catch (error) {
    host.log.info("codex_version_unknown", { error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

/** The app-server path (`codex.appServer`): only for a Codex version whose exchanges were recorded; any other keeps `codex exec`. */
function appServerOf(host: AgentHost, settings: CodexSettings, version: string | null): AppServerDeps | null {
  if (!settings.appServer) return null;
  if (appServerVersionOf(version) !== null) return { requests: host.requests };
  host.log.info("codex_app_server_unknown_version", { version: version ?? "", known: Object.keys(APP_SERVER_VERSIONS).join(", ") });
  return null;
}

/** What this machine announces: without a Codex Fardesk can run, nothing is started or written; without the app-server, nothing is asked. */
function announced(runs: CodexRuns | null, appServer: AppServerDeps | null): Pick<AgentRuntime, "capabilities" | "readOnlyMessage"> {
  if (runs === null) return { capabilities: READ_ONLY_CAPABILITIES };
  const asked: readonly Capability[] = ["approve", "answer"];
  return { readOnlyMessage: CODEX_HELD_MESSAGE, ...(appServer === null ? { capabilities: codexDescriptor.capabilities.filter((capability) => !asked.includes(capability)) } : {}) };
}

/** Why Codex cannot start here, said only where `codex.start` wants it and its program is not found (a Codex that is there and does not answer says nothing). */
function missingOf(host: AgentHost, settings: CodexSettings, runs: CodexRuns | null): Pick<AgentMachineInfo, "missing"> {
  if (runs !== null || !settings.start) return {};
  const missing = codexFinder(host).missing(codexProgram(settings.binary));
  return missing === null ? {} : { missing };
}

function runtimeOf(host: AgentHost, settings: CodexSettings, version: string | null): AgentRuntime | null {
  const homes = host.source.codexHomes ?? [];
  const holder: { source: SessionSource | null } = { source: null };
  const lookup: ChatLookup = (sessionId) => {
    const facts = holder.source?.find(sessionId);
    return facts === undefined ? undefined : { cwd: facts.cwd, home: facts.home ?? "" };
  };
  const appServer = appServerOf(host, settings, version);
  const runs = settings.start && version !== null ? createCodexRuns({ host, settings, homes, lookup, env: process.env, appServer, programs: codexFinder(host) }) : null;
  const writes = runs === null ? { owned: NO_OWNED_CHATS, writable: false } : { owned: runs.view, writable: true, asks: runs.asks, notices: runs.notices };
  const source = createCodexSessionSource(host.source, writes);
  if (source === null) return null;
  holder.source = source;
  return {
    source,
    actions: runs?.actions ?? {},
    ...announced(runs, runs === null ? null : appServer),
    // the feature goes when the app-server path breaks: an app then knows a Codex chat no longer asks the phone
    machine: () => ({ version, homes: homeNames(homes), ...(runs?.serverOn() === true ? { features: [CODEX_APPROVALS_FEATURE] } : {}), ...missingOf(host, settings, runs) }),
    close: async (): Promise<void> => { await runs?.close(); },
  };
}

export const codexAdapter: AgentAdapter = {
  descriptor: codexDescriptor,
  // The keys of `codex` in config.json are the daemon's own section (codex.enabled, start, binary, sandbox), not `agents.codex`.
  configSchema: z.looseObject({}),
  createSource: (deps) => createCodexSessionSource(deps),
  async create(host) {
    // A machine without a Codex home shows nothing of it: no source, no entry in the machine's agent list.
    if ((host.source.codexHomes ?? []).length === 0) return null;
    const settings = codexConfigOf(host.config);
    return runtimeOf(host, settings, await versionOf(host, settings));
  },
};
