// The Claude Code adapter: its read side (sessions of the Claude homes) and everything else it does (runtime.ts).
import { z } from "zod";
import type { AgentAdapter } from "../types.js";
import { claudeDescriptor } from "./descriptor.js";
import { claudeCli } from "./cli/index.js";
import { createClaudeRuntime } from "./runtime.js";
import { createClaudeSessionSource } from "./sessions/claudeSource.js";

export const claudeAdapter: AgentAdapter = {
  descriptor: claudeDescriptor,
  cli: claudeCli,
  // No options of its own yet: the legacy top-level keys (claudeHomes, owned, ...) stay valid for all of major 4.
  configSchema: z.looseObject({}),
  createSource: (deps, events) => createClaudeSessionSource(deps, events),
  create: async (host) => createClaudeRuntime(host),
};
