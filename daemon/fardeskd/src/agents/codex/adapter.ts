// The Codex adapter: its chats are listed and read from the Codex homes. Where the Codex command answers `--version` and
// `codex.start` is on, chats Fardesk runs itself (`codex exec`, one process per turn) can also be started and written to;
// a chat that a terminal holds never can. With `codex.appServer` on and a recorded Codex version, those turns run through
// `codex app-server` and Codex's approvals and questions go to the phone. Everything else stays read only, as before.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { homeNames } from "../../config/claudeHomes.js";
import { codexHomesOf } from "../../config/codexHomes.js";
import { SHARED_SKILLS } from "../../skill/skillCopy.js";
import { finderOf, missingProgram, programVersion } from "../adapterKit.js";
import { READ_ONLY_CAPABILITIES } from "../chatFacts.js";
import { NO_OWNED_CHATS } from "../ownedView.js";
import type { AgentAdapter, AgentHost, AgentRuntime, Capability } from "../types.js";
import { APP_SERVER_VERSIONS, appServerVersionOf } from "./appServerVersions.js";
import { codexConfigOf } from "./config.js";
import type { CodexSettings } from "./config.js";
import { CODEX_HELD_MESSAGE, codexDescriptor } from "./descriptor.js";
import { CODEX_APPROVALS_FEATURE } from "./launch.js";
import type { AppServerDeps } from "./launch.js";
import { codexProgram } from "./program.js";
import { createCodexRuns } from "./runs.js";
import type { CodexChatLookup, CodexRuns } from "./runs.js";
import { createCodexSessionSource } from "./source.js";
import type { CodexSessionSource } from "./source.js";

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

function runtimeOf(host: AgentHost, settings: CodexSettings, version: string | null): AgentRuntime | null {
  const homes = host.source.codexHomes ?? [];
  const holder: { source: CodexSessionSource | null } = { source: null };
  const lookup: CodexChatLookup = (sessionId) => {
    const facts = holder.source?.find(sessionId);
    return facts === undefined ? undefined : { cwd: facts.cwd, home: facts.home ?? "", stale: holder.source?.stale(sessionId) === true };
  };
  const appServer = appServerOf(host, settings, version);
  const runs = settings.start && version !== null ? createCodexRuns({ host, settings, homes, lookup, env: process.env, appServer, programs: finderOf(host) }) : null;
  const writes = runs === null ? { owned: NO_OWNED_CHATS, writable: false } : { owned: runs.view, writable: true, asks: runs.asks, notices: runs.notices };
  const source = createCodexSessionSource(host.source, writes);
  if (source === null) return null;
  holder.source = source;
  return {
    source,
    actions: runs?.actions ?? {},
    ...announced(runs, runs === null ? null : appServer),
    // the feature goes when the app-server path breaks: an app then knows a Codex chat no longer asks the phone
    machine: () => ({ version, homes: homeNames(homes), ...(runs?.serverOn() === true ? { features: [CODEX_APPROVALS_FEATURE] } : {}), ...missingProgram(host, codexProgram(settings.binary), runs === null && settings.start) }),
    close: async (): Promise<void> => { await runs?.close(); },
  };
}

const SANDBOX_NOTE = "this command ran inside the Codex sandbox, which has no network access, so the answer says nothing about Fardesk: run it again outside the sandbox (ask for that permission)";

export const codexAdapter: AgentAdapter = {
  descriptor: codexDescriptor,
  sessionVariable: "CODEX_THREAD_ID",
  skillFolders: (config, home) => (codexHomesOf(config ?? { codex: { enabled: true } }).some(({ path }) => existsSync(path)) ? [join(home, SHARED_SKILLS)] : []),
  blockedNetwork: (env) => (env["CODEX_SANDBOX_NETWORK_DISABLED"] === "1" ? SANDBOX_NOTE : null),
  // The keys of `codex` in config.json are the daemon's own section (codex.enabled, start, binary, sandbox), not `agents.codex`.
  configSchema: z.looseObject({}),
  createSource: (deps) => createCodexSessionSource(deps),
  async create(host) {
    // A machine without a Codex home shows nothing of it: no source, no entry in the machine's agent list.
    if ((host.source.codexHomes ?? []).length === 0) return null;
    const settings = codexConfigOf(host.config);
    // a Codex that is there and does not answer `--version` is not missing: it says nothing
    return runtimeOf(host, settings, await programVersion(host, codexProgram(settings.binary), "codex_version_unknown"));
  },
};
