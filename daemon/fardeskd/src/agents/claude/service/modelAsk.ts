// One small question to a model, through the user's own Claude Code login: a short system prompt, no tools, one turn,
// nothing written to disk. Used by the housekeeping that names chats (service/chatNames.ts).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import type { Query, SpawnOptions, SpawnedProcess } from "@anthropic-ai/claude-agent-sdk";
import { spawnInGroup } from "../../../config/bind.js";
import type { Logger } from "../../../core/log.js";
import { FardeskError } from "../../../core/errors.js";
import { programs } from "../../program.js";
import type { ProgramFinder } from "../../program.js";
import { withTimeout } from "../foreign/timing.js";
import { claudeHomeEnv } from "../owned/claudeEnv.js";
import { claudeProgram } from "../program.js";

/** How long one model call may take: a claude that never answers (offline, retry loops, a stuck login) must not hold the namer or the request (#317). */
export const MODEL_ASK_DEADLINE_MS = 90_000;

export type ModelAskOptions = {
  /** `claudeBinary` of the config, looked up at every call (agents/program.ts). */
  claudeBinary: string;
  /** The lookup of the program; absent: the daemon's own. */
  programs?: Pick<ProgramFinder, "find">;
  /** The Claude home (path) whose login pays for the call. */
  claudeHome: string;
  model: string;
  log: Logger;
  /** Default `MODEL_ASK_DEADLINE_MS`; a test shortens it. */
  deadlineMs?: number;
};

export type ModelAsk = (system: string, prompt: string) => Promise<string>;

// A working folder in the system temp folder: the session store treats such a process as automation
// (sessions/automation.ts), so the helper is never listed, streamed or pushed. It is made fresh for each call, private
// (mode 700) and with a random name (N-7): a folder of a fixed name could be made first by another user of a shared /tmp.
// The call removes it when it ends (#317): one folder per daemon start was left behind before.
export const HELPER_PREFIX = "fardesk-model-ask-";

/** A new private working folder for one model call. */
export function makeHelperDir(): string {
  return mkdtempSync(join(tmpdir(), HELPER_PREFIX));
}

/** Ends one started claude with every process it started (its process group). */
type GroupEnd = () => void;

/** Starts claude in a process group of its own, so the deadline can end it with its children. */
function startInGroup(started: GroupEnd[]): (options: SpawnOptions) => SpawnedProcess {
  return (options) => {
    const { child, endGroup } = spawnInGroup({ command: options.command, args: options.args, cwd: options.cwd, env: options.env });
    started.push(endGroup);
    options.signal.addEventListener("abort", endGroup);
    return child;
  };
}

async function resultOf(stream: Query, options: ModelAskOptions): Promise<string> {
  for await (const message of stream) {
    if (message.type !== "result") continue;
    if (message.subtype !== "success") throw new FardeskError("internal", `the model call ended with ${message.subtype}`);
    const { input_tokens: inputTokens, output_tokens: outputTokens } = message.usage;
    options.log.info("model_ask_done", { model: options.model, inputTokens, outputTokens, costUsd: message.total_cost_usd });
    return message.result;
  }
  throw new FardeskError("internal", "the model call ended without a result");
}

/** The one-turn, tool-less call in `cwd`; every claude it starts is put into `started`. */
function askQuery(options: ModelAskOptions, call: { system: string; prompt: string; program: string; cwd: string }, started: GroupEnd[]): Query {
  return query({
    prompt: call.prompt,
    options: {
      model: options.model,
      systemPrompt: call.system,
      tools: [],
      maxTurns: 1,
      persistSession: false,
      settingSources: [],
      cwd: call.cwd,
      pathToClaudeCodeExecutable: call.program,
      env: claudeHomeEnv(options.claudeHome, process.env),
      spawnClaudeCodeProcess: startInGroup(started),
    },
  });
}

export function createModelAsk(options: ModelAskOptions): ModelAsk {
  const finder = options.programs ?? programs;
  const deadlineMs = options.deadlineMs ?? MODEL_ASK_DEADLINE_MS;
  return async (system, prompt) => {
    const program = await finder.find(claudeProgram(options.claudeBinary));
    const cwd = makeHelperDir();
    const started: GroupEnd[] = [];
    const stream = askQuery(options, { system, prompt, program, cwd }, started);
    try {
      return await withTimeout(resultOf(stream, options), deadlineMs, () => new FardeskError("internal", `the model did not answer within ${deadlineMs} ms`));
    } catch (error) {
      // A call that failed or ran out of time may leave claude and its children running: they go with it.
      for (const endGroup of started) endGroup();
      throw error;
    } finally {
      stream.close();
      removeHelperDir(cwd, options.log);
    }
  };
}

/** A folder that cannot be removed is logged, not thrown: the answer of the call is still good. */
function removeHelperDir(cwd: string, log: Logger): void {
  try {
    rmSync(cwd, { recursive: true, force: true });
  } catch (error) {
    log.warn("model_ask_folder_left", { cwd, error: (error as Error).message });
  }
}
