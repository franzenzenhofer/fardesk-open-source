// The Claude Code adapter: its read side (sessions of the Claude homes) and everything else it does (runtime.ts).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { homePaths } from "../../config/claudeHomes.js";
import type { AgentAdapter } from "../types.js";
import { claudeDescriptor } from "./descriptor.js";
import { claudeCli } from "./cli/index.js";
import { createClaudeRuntime } from "./runtime.js";
import { createClaudeSessionSource } from "./sessions/claudeSource.js";

export const claudeAdapter: AgentAdapter = {
  descriptor: claudeDescriptor,
  sessionVariable: "CLAUDE_CODE_SESSION_ID",
  skillFolders: (config, home) => (config === null ? [join(home, ".claude")] : homePaths(config.claudeHomes)).filter((path) => existsSync(path)).map((path) => join(path, "skills")),
  cli: claudeCli,
  // No options of its own yet: the legacy top-level keys (claudeHomes, owned, ...) stay valid for all of major 4.
  configSchema: z.looseObject({}),
  createSource: (deps, events) => createClaudeSessionSource(deps, events),
  create: async (host) => createClaudeRuntime(host),
};
