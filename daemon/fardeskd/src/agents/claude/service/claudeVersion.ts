// The installed Claude Code version, read from `claude --version` without holding anything up.
import type { RunCommand } from "../../../config/bind.js";
import type { Config } from "../../../config/config.js";
import type { Logger } from "../../../core/log.js";
import { programs } from "../../program.js";
import type { ProgramFinder } from "../../program.js";
import { claudeProgram } from "../program.js";

/** The Claude Code version, null until `claude --version` has answered (or while it cannot run). */
export type ClaudeVersionWatch = { current(): string | null; close(): void };

/** How long to wait before asking again after `claude --version` gave no version. */
export const CLAUDE_VERSION_RETRY_MS = 60_000;

// Runs `<claude> --version` once, with the program the lookup finds now (agents/program.ts); "2.1.325 (Claude Code)"
// becomes "2.1.325". Null when it is not found or cannot run.
export async function readClaudeVersion(binary: string, run: RunCommand, log: Logger, finder: Pick<ProgramFinder, "find"> = programs): Promise<string | null> {
  try {
    const token = (await run(await finder.find(claudeProgram(binary)), ["--version"])).trim().split(/\s/, 1).join("");
    return token === "" ? null : token;
  } catch (error) {
    log.warn("claude_version_unavailable", { binary, error: String(error) });
    return null;
  }
}

/**
 * Starts `claude --version` without waiting: it can take up to its 20 s deadline and the daemon must listen before
 * that. Without an answer it asks again every `retryMs` until one comes: right after a boot the machine can be too
 * busy to answer in 20 s, and a single try left the version empty until the next daemon restart (2026-11-25).
 */
export function watchClaudeVersion(config: Config, run: RunCommand, log: Logger, retryMs = CLAUDE_VERSION_RETRY_MS): ClaudeVersionWatch {
  let version: string | null = null;
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  const attempt = (): void => {
    void readClaudeVersion(config.claudeBinary, run, log).then((found) => {
      version = found;
      if (found !== null || closed) return;
      timer = setTimeout(attempt, retryMs);
      timer.unref();
    });
  };
  attempt();
  return {
    current: (): string | null => version,
    close: (): void => {
      closed = true;
      clearTimeout(timer);
    },
  };
}
