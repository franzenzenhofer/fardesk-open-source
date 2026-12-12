import { execFile, execFileSync, spawn } from "node:child_process";
import type { ChildProcess, ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { closeSync, openSync } from "node:fs";
import { FardeskError } from "../core/errors.js";
import type { Config } from "./config.js";
import { PRIVATE_FILE_MODE } from "./fileModes.js";
import { TAILSCALE_COMMAND, createTailscaleProbe, describeState } from "./tailscale.js";
import { TAILSCALE_KEYWORD, bindAddressProblem } from "./tailnetOnly.js";
import { startError } from "./workFolder.js";

export type RunCommand = (command: string, args: string[]) => Promise<string>;

export type RunWithInput = (command: string, args: string[], input: string) => Promise<string>;

/**
 * Every external tool (ps, tailscale, osascript, tmux, claude) gets a hard deadline. A tool that hangs must never hang
 * the daemon: on 2026-11-21 `ps` hung on processes stuck in uninterruptible sleep, callers without a deadline kept
 * waiting and new calls piled up to the per-user process limit. The deadline rejects on its own clock: a process in
 * uninterruptible sleep ignores even SIGKILL, so waiting for its exit would hang again.
 */
export const COMMAND_TIMEOUT_MS = 20_000;
/** Output limit of a command: `tailscale status --json` grows with the peer list (about 2 KB per peer), far past execFile's default 1 MB on a big tailnet. */
export const COMMAND_MAX_BUFFER_BYTES = 64 * 1024 * 1024;

// `input`, when given, is written to the command's stdin.
function execute(command: string, args: string[], input: string | null, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (finish: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      finish();
    };
    const child = execFile(command, args, { maxBuffer: COMMAND_MAX_BUFFER_BYTES }, (error, stdout, stderr) => {
      settle(() => {
        if (error === null) resolve(stdout);
        else reject(new Error(stderr.trim() || error.message));
      });
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      settle(() => {
        reject(new Error(`${command} did not answer within ${timeoutMs / 1000} s`));
      });
    }, timeoutMs);
    if (input !== null) child.stdin?.end(input);
  });
}

export function createRunCommand(timeoutMs: number): RunCommand {
  return async (command, args) => execute(command, args, null, timeoutMs);
}

export const runCommand: RunCommand = createRunCommand(COMMAND_TIMEOUT_MS);

export async function runCommandWithInput(command: string, args: string[], input: string): Promise<string> {
  return execute(command, args, input, COMMAND_TIMEOUT_MS);
}

/** For the few callers that cannot be async (the registry read): same deadline and buffer as `runCommand`; a non-zero exit throws with its `status`. */
/**
 * The environment for a command whose output the daemon PARSES for dates or other words of the system: the C locale,
 * whatever language the machine runs in. A machine in German printed the month of a process start as "Dez", which is no
 * date to JavaScript: from 2026-12-01 on that machine no chat counted as running and no new chat could start.
 */
export const C_LOCALE_ENV: NodeJS.ProcessEnv = { LC_ALL: "C", LANG: "C" };

/** `env`: added to the daemon's own environment for this one command (`C_LOCALE_ENV` for output that is parsed for dates). */
export function runCommandSync(command: string, args: string[], env?: NodeJS.ProcessEnv): string {
  return execFileSync(command, args, {
    encoding: "utf8", timeout: COMMAND_TIMEOUT_MS, maxBuffer: COMMAND_MAX_BUFFER_BYTES, stdio: ["ignore", "pipe", "ignore"],
    ...(env === undefined ? {} : { env: { ...process.env, ...env } }),
  });
}

/** Signals the process group led by `pid`: the process and every process it started. */
function signalGroup(pid: number | undefined, signal: NodeJS.Signals): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, signal);
  } catch {
    // The group ended on its own in the meantime.
  }
}

/** Kills the process group led by `pid`. */
function killGroup(pid: number | undefined): void {
  signalGroup(pid, "SIGKILL");
}

export type GroupJob = { command: string; args: string[]; cwd?: string | undefined; env: NodeJS.ProcessEnv };

export type GroupedProcess = {
  /** stdin and stdout are pipes, stderr is ignored. */
  child: ChildProcessByStdio<Writable, Readable, null>;
  /** Kills the whole group, unless the process has ended already. */
  endGroup: () => void;
};

/**
 * A process in a group of its own, spoken to over stdin and stdout (claude for a one-turn model call). It has no
 * deadline of its own: its caller holds one and ends the group with `endGroup` on failure or timeout, so the process
 * goes together with every process it started.
 */
export function spawnInGroup(job: GroupJob): GroupedProcess {
  const child = spawn(job.command, job.args, { cwd: job.cwd, env: job.env, stdio: ["pipe", "pipe", "ignore"], detached: true });
  return {
    child,
    endGroup: (): void => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      killGroup(child.pid);
    },
  };
}

/**
 * A short question to a program that may hang or print noise (the user's login shell asked for its PATH): what it
 * printed, or nothing when it could not start or ran past the deadline. It runs in a group of its own without stdin
 * (a profile that waits for input reads end of file), and on the deadline the whole group is killed. Never throws.
 */
export function runProbe(command: string, args: string[], timeoutMs: number, maxChars: number): Promise<string> {
  return new Promise((resolve) => {
    let output = "";
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(output);
    };
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"], detached: true });
    const timer = setTimeout(() => {
      output = "";
      killGroup(child.pid);
      finish();
    }, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { output = (output + chunk).slice(-maxChars); });
    child.on("error", () => { output = ""; finish(); });
    child.on("close", finish);
  });
}


export type StreamedJob = {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  /** Receives the child's stdout and stderr as they come (long jobs whose output the user watches). */
  attach(stdout: NodeJS.ReadableStream, stderr: NodeJS.ReadableStream): void;
};

/** A long command whose output streams to the user (`fardeskd update`), with its own, longer deadline. Resolves the
 * exit code, null when it was killed by a signal or the deadline, or the start error. */
export function runStreamed(job: StreamedJob): Promise<number | null | Error> {
  return new Promise((resolve) => {
    const child = spawn(job.command, job.args, { stdio: ["ignore", "pipe", "pipe"], env: job.env });
    job.attach(child.stdout, child.stderr);
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve(new Error(`${job.command} did not finish within ${job.timeoutMs / 1000} s`));
    }, job.timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

export type DetachedJob = { command: string; args: string[]; env: NodeJS.ProcessEnv; logPath: string; onError: (error: Error) => void };

/**
 * The one process without a deadline: the self-update installer restarts the daemon's own service, so it must outlive
 * this process (new session via `detached`, `unref`). Its output goes to `logPath`; `onError` = it could not be started.
 */
export function spawnDetached(job: DetachedJob): void {
  const log = openSync(job.logPath, "a", PRIVATE_FILE_MODE);
  const child = spawn(job.command, job.args, { detached: true, stdio: ["ignore", log, log], env: job.env });
  closeSync(log);
  child.once("error", job.onError);
  child.unref();
}

export type OwnedProcess = {
  /** undefined when the process could not be started (`exited` then holds the error). */
  pid: number | undefined;
  /** Writes one line (LF added) to the process's stdin. */
  send(line: string): void;
  /** Closes stdin: the orderly end of a process that reads its commands from it. */
  closeInput(): void;
  /** SIGTERM to its process group now, SIGKILL to the group when its pipes are still open after `graceMs`. */
  terminate(graceMs: number): void;
  /** Resolves once the process has ended (its pipes closed, or a bounded time after its exit): its exit code, null when a signal ended it, or the start error. */
  exited: Promise<number | null | Error>;
  /** The last `ERROR_TAIL_CHARS` characters the process wrote to stderr: why it ended, when it ends early (#217). */
  errorOutput(): string;
};

/** How much of a process's stderr is kept: enough for the reason it gives, bounded for a process that writes a lot. */
export const ERROR_TAIL_CHARS = 2000;

export type OwnedJob = {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  cwd: string;
  /** Every complete line (LF) of the process's stdout; with `mergeStderr` also of its stderr. */
  onLine(line: string): void;
  /** true: stderr lines go to `onLine` too (default: only its last part is kept, `errorOutput`). */
  mergeStderr?: boolean;
};

export type SpawnOwned = (job: OwnedJob) => OwnedProcess;

/** Hands every complete line of a stream to `onLine`; what follows the last LF waits for the next chunk. */
function lineSplitter(onLine: (line: string) => void): (chunk: string) => void {
  let pending = "";
  return (chunk) => {
    const lines = (pending + chunk).split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) if (line !== "") onLine(line);
  };
}

/** How long the end of an owned process waits for its pipes after the process itself exited. */
export const PIPES_CLOSE_MS = 1000;

/**
 * Resolves once the process has ended: when its pipes closed, or `PIPES_CLOSE_MS` after it exited, because a process it
 * started (a helper of a launcher script) may keep them open and must not keep a stop or the daemon's close waiting.
 * `onClosed`: the pipes closed.
 */
function endOf(child: ChildProcess, job: OwnedJob, onClosed: () => void): Promise<number | null | Error> {
  return new Promise((resolve) => {
    child.on("error", (error) => { resolve(startError(error, job)); });
    child.on("exit", (code) => { setTimeout(() => { resolve(code); }, PIPES_CLOSE_MS).unref(); });
    child.on("close", (code) => { onClosed(); resolve(code); });
  });
}

/**
 * The second kind of process the daemon starts: one that lives as long as the chat it carries (an agent's RPC process
 * for a chat Fardesk runs itself) and is spoken to over stdin and stdout. It has no deadline of its own: its owner ends
 * it (`closeInput`, then `terminate`) and the agent's `close` ends every owner. The last part of its stderr is kept
 * (`errorOutput`), complete once `exited` resolves when the pipes closed. A process that cannot start ends with the reason in words
 * (`startError`): the folder or the program that is not there.
 */
export const spawnOwned: SpawnOwned = (job) => {
  // a group of its own, so `terminate` reaches every process the agent started, not just the agent
  const child = spawn(job.command, job.args, { cwd: job.cwd, env: job.env, stdio: ["pipe", "pipe", "pipe"], detached: true });
  let closed = false;
  const exited = endOf(child, job, () => { closed = true; });
  let errors = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", lineSplitter((line) => { job.onLine(line); }));
  child.stderr.setEncoding("utf8");
  const merged = job.mergeStderr === true ? lineSplitter((line) => { job.onLine(line); }) : null;
  child.stderr.on("data", (chunk: string) => {
    errors = (errors + chunk).slice(-ERROR_TAIL_CHARS);
    merged?.(chunk);
  });
  child.stdin.on("error", () => undefined);
  return {
    pid: child.pid,
    send: (line): void => { child.stdin.write(`${line}\n`); },
    closeInput: (): void => { child.stdin.end(); },
    terminate(graceMs): void {
      // a group whose pipes are all closed is gone (or holds nothing of ours): its id may name another group by now
      if (closed) return;
      signalGroup(child.pid, "SIGTERM");
      setTimeout(() => { if (!closed) killGroup(child.pid); }, graceMs).unref();
    },
    exited,
    errorOutput: () => errors,
  };
};

/** The checked literal bind address (a test daemon's loopback), or null when the config says "tailscale" (the address then comes from the tailnet). */
export function literalBindAddress(config: Config): string | null {
  const problem = bindAddressProblem(config.bind.address);
  if (problem !== null) throw new FardeskError("invalid_request", problem);
  return config.bind.address === TAILSCALE_KEYWORD ? null : config.bind.address;
}

export async function resolveBindAddress(config: Config, run: RunCommand, commands: string[] = [TAILSCALE_COMMAND]): Promise<string> {
  const literal = literalBindAddress(config);
  if (literal !== null) return literal;
  const state = await createTailscaleProbe(commands, run, () => undefined)();
  if (state.kind !== "running") throw new FardeskError("conflict", describeState(state));
  return state.address;
}
