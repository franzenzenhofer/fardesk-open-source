// One turn of a Codex chat Fardesk runs: `codex exec --json` (or `codex exec resume`) is a process that does one turn and
// exits. Its JSON lines tell the id of a new chat (`thread.started`); the chat itself is read from Codex's own files.
// The prompt goes in over stdin (`-`), so no text of the user can be taken for an option.
import { setTimeout as sleep } from "node:timers/promises";
import type { OwnedProcess, SpawnOwned } from "../../config/bind.js";
import { FardeskError } from "../../core/errors.js";
import { errorCode } from "../../core/processes.js";

/** How long a turn that was asked to stop (SIGINT) may take before it is terminated (SIGTERM, then SIGKILL after the same time). */
export const INTERRUPT_GRACE_MS = 5000;

export type TurnJob ={ command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; prompt: string };

/** How the process ended and the last thing Codex or the shell said about a problem. */
export type TurnExit = { code: number | null | Error; problem: string | null };

export type RunningTurn = {
  pid: number | undefined;
  /** The id Codex gave the chat; rejects when the process ends without one. */
  thread(): Promise<string>;
  exited: Promise<TurnExit>;
  /** SIGINT, then SIGTERM when the turn is still there after the grace time. Resolves when the process is gone. */
  stop(graceMs: number): Promise<void>;
};

type JsonLine = { type?: unknown; thread_id?: unknown; message?: unknown; error?: { message?: unknown } };
type Waiter = { resolve(id: string): void; reject(error: Error): void };

function parse(line: string): JsonLine | null {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === "object" && value !== null ? value : null;
  } catch {
    return null;
  }
}

/** What a line says that went wrong: an `error` event, a failed turn, or text that is not JSON at all (the shell or Codex printing a message). */
function problemOf(line: string, parsed: JsonLine | null): string | null {
  if (parsed === null) return line;
  if (parsed.type === "error" && typeof parsed.message === "string") return parsed.message;
  if (parsed.type === "turn.failed" && typeof parsed.error?.message === "string") return parsed.error.message;
  return null;
}

function noThread({ code, problem }: TurnExit): FardeskError {
  // a folder or program that is not there (config/workFolder.ts) keeps its own code and words
  if (code instanceof FardeskError) return new FardeskError(code.code, `Codex did not start a chat: ${code.message}`);
  const how = code instanceof Error ? `could not be started: ${code.message}` : code === null ? "was stopped" : `exited with code ${code}`;
  const trace = { exit: how, lines: problem === null ? [] : [problem] };
  return new FardeskError("conflict", `Codex did not start a chat (it ${how})${problem === null ? "" : `: ${problem}`}`, trace);
}

function signal(pid: number | undefined, name: NodeJS.Signals): void {
  if (pid === undefined) return;
  try {
    process.kill(pid, name);
  } catch (error) {
    if (errorCode(error) !== "ESRCH") throw error;
  }
}

/** Resolves true when `done` settles within `ms`. */
export async function within(done: Promise<unknown>, ms: number): Promise<boolean> {
  const timer = new AbortController();
  const settled = await Promise.race([done.then(() => true), sleep(ms, false, { signal: timer.signal, ref: false }).catch(() => false)]);
  timer.abort();
  return settled;
}

async function stopTurn(child: OwnedProcess, exited: Promise<TurnExit>, graceMs: number): Promise<void> {
  signal(child.pid, "SIGINT");
  if (!(await within(exited, graceMs))) child.terminate(graceMs);
  await exited;
}

/** What the output of one turn has said so far. */
type Progress = {
  onLine(line: string): void;
  /** The last thing that went wrong: an error event, a failed turn or a plain text line. */
  problem(): string | null;
  /** The chat id once `thread.started` came; rejects when the process ends first. */
  thread(): Promise<string>;
  ended(exit: TurnExit): void;
  isEnded(): boolean;
};

function createProgress(): Progress {
  let threadId: string | null = null;
  let exit: TurnExit | null = null;
  let problem: string | null = null;
  const waiters: Waiter[] = [];
  return {
    onLine(line): void {
      const parsed = parse(line);
      if (parsed?.type === "thread.started" && typeof parsed.thread_id === "string" && threadId === null) {
        threadId = parsed.thread_id;
        for (const waiter of waiters.splice(0)) waiter.resolve(threadId);
        return;
      }
      problem = problemOf(line, parsed) ?? problem;
    },
    problem: () => problem,
    thread: async () => new Promise<string>((resolve, reject) => {
      if (threadId !== null) resolve(threadId);
      else if (exit !== null) reject(noThread(exit));
      else waiters.push({ resolve, reject });
    }),
    ended(result): void {
      exit = result;
      for (const waiter of waiters.splice(0)) waiter.reject(noThread(result));
    },
    isEnded: () => exit !== null,
  };
}

/** Starts the process with stdin closed after the prompt. A job that cannot start still answers: `exited` then holds the error. */
export function startTurn(spawn: SpawnOwned, job: TurnJob): RunningTurn {
  const progress = createProgress();
  const child = spawn({
    command: job.command, args: job.args, env: job.env, cwd: job.cwd, mergeStderr: true,
    onLine: (line) => { progress.onLine(line); },
  });
  const exited = child.exited.then((code): TurnExit => ({ code, problem: progress.problem() }));
  void exited.then((result) => { progress.ended(result); });
  child.send(job.prompt);
  child.closeInput();
  return {
    pid: child.pid,
    thread: async () => progress.thread(),
    exited,
    // a process that is already gone gets no signal (its pid may belong to another process by now)
    stop: async (graceMs): Promise<void> => { if (!progress.isEnded()) await stopTurn(child, exited, graceMs); },
  };
}
