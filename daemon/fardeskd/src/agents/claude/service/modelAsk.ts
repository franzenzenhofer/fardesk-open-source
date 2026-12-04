// One small question to a model, through the user's own Claude Code login: a short system prompt, no tools, one turn,
// nothing written to disk. Used by the housekeeping that names chats (service/chatNames.ts).
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import type { Logger } from "../../../core/log.js";
import { FardeskError } from "../../../core/errors.js";
import { programs } from "../../program.js";
import type { ProgramFinder } from "../../program.js";
import { claudeHomeEnv } from "../owned/claudeEnv.js";
import { claudeProgram } from "../program.js";

export type ModelAskOptions = {
  /** `claudeBinary` of the config, looked up at every call (agents/program.ts). */
  claudeBinary: string;
  /** The lookup of the program; absent: the daemon's own. */
  programs?: Pick<ProgramFinder, "find">;
  /** The Claude home (path) whose login pays for the call. */
  claudeHome: string;
  model: string;
  log: Logger;
};

export type ModelAsk = (system: string, prompt: string) => Promise<string>;

// A working folder in the system temp folder: the session store treats such a process as automation
// (sessions/automation.ts), so the helper is never listed, streamed or pushed. It is made fresh by this process, private
// (mode 700) and with a random name (N-7): a folder of a fixed name could be made first by another user of a shared /tmp.
const HELPER_PREFIX = "fardesk-model-ask-";
let helperFolder: string | null = null;

/** This process's private working folder of the model call; made again when the temp folder was cleaned under it. */
export function helperDir(): string {
  if (helperFolder === null || !existsSync(helperFolder)) helperFolder = mkdtempSync(join(tmpdir(), HELPER_PREFIX));
  return helperFolder;
}

export function createModelAsk(options: ModelAskOptions): ModelAsk {
  const finder = options.programs ?? programs;
  return async (system, prompt) => {
    const program = await finder.find(claudeProgram(options.claudeBinary));
    const cwd = helperDir();
    const stream = query({
      prompt,
      options: {
        model: options.model,
        systemPrompt: system,
        tools: [],
        maxTurns: 1,
        persistSession: false,
        settingSources: [],
        cwd,
        pathToClaudeCodeExecutable: program,
        env: claudeHomeEnv(options.claudeHome, process.env),
      },
    });
    for await (const message of stream) {
      if (message.type !== "result") continue;
      if (message.subtype !== "success") throw new FardeskError("internal", `the model call ended with ${message.subtype}`);
      const { input_tokens: inputTokens, output_tokens: outputTokens } = message.usage;
      options.log.info("model_ask_done", { model: options.model, inputTokens, outputTokens, costUsd: message.total_cost_usd });
      return message.result;
    }
    throw new FardeskError("internal", "the model call ended without a result");
  };
}
