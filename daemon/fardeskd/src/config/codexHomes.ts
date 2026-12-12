// The Codex homes of a machine: where Codex CLI keeps its sessions (`CODEX_HOME`, default ~/.codex).
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { ClaudeHomeEntry } from "./claudeHomes.js";
import { expandHome } from "./homePath.js";

const DEFAULT_CODEX_FOLDER = ".codex";

/** What the discovery needs of the config: the off switch and the optional explicit list. */
export type CodexConfig = { codex: { enabled: boolean }; codexHomes?: ClaudeHomeEntry[] | undefined };

/**
 * Off (`codex.enabled: false`): none. A configured `codexHomes` list wins as written. Else the folder `$CODEX_HOME`
 * names, else ~/.codex, each only when the folder exists, so a machine without Codex shows nothing.
 */
export function codexHomesOf(config: CodexConfig, env: NodeJS.ProcessEnv = process.env, exists: (path: string) => boolean = existsSync): ClaudeHomeEntry[] {
  if (!config.codex.enabled) return [];
  if (config.codexHomes !== undefined) return config.codexHomes;
  const named = env["CODEX_HOME"];
  const path = named !== undefined && named !== "" ? expandHome(named) : join(homedir(), DEFAULT_CODEX_FOLDER);
  return exists(path) ? [{ path, name: basename(path) }] : [];
}
