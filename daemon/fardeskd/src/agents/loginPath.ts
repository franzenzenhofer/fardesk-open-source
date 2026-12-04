// The PATH of the user's login shell: the last place an agent's program is looked for (program.ts). The service that
// runs the daemon has a PATH of its own, written when it was installed; a program installed later (Claude Code's native
// installer puts it into ~/.local/bin) is often only on the PATH the shell profile builds. The shell is asked once,
// with a short deadline, and the answer is kept for some minutes. A shell that hangs, fails or prints noise never
// fails anything: the answer is then "no PATH", and the lookup goes on without it.
import { userInfo } from "node:os";
import { runProbe } from "../config/bind.js";

const START = "__FARDESK_LOGIN_PATH_START__";
const END = "__FARDESK_LOGIN_PATH_END__";
/** What the shell runs: its PATH between two markers, so whatever the profile prints around it is ignored. */
export const LOGIN_PATH_SCRIPT = `printf '\\n${START}%s${END}\\n' "$PATH"`;
/** How long the shell may take: a start waits at most this long, and only when nothing else found the program. */
export const LOGIN_PATH_TIMEOUT_MS = 3000;
/** How long an answer is kept. */
export const LOGIN_PATH_TTL_MS = 5 * 60_000;
/** How long "no answer" is kept: a shell that hangs is not asked again at every start. */
export const LOGIN_PATH_FAILED_TTL_MS = 60_000;
/** More output than this is not read: a profile that prints a lot is cut off, and the markers then decide. */
const MAX_OUTPUT_CHARS = 64 * 1024;

/**
 * The PATH between the markers of the last complete pair, with only its absolute folders; null when there is none.
 * Noise before or after (a banner, a greeting, colour codes, an error of a profile line) does not matter.
 */
export function parseLoginPath(output: string): string | null {
  const start = output.lastIndexOf(START);
  if (start < 0) return null;
  const from = start + START.length;
  const end = output.indexOf(END, from);
  if (end < 0) return null;
  const value = output.slice(from, end);
  if (/[\r\n\0]/.test(value)) return null;
  const dirs = value.split(":").filter((dir) => dir.startsWith("/"));
  return dirs.length === 0 ? null : dirs.join(":");
}

/** Runs the shell and resolves with what it printed (cut at the limit), or "" when it failed or took too long. Never rejects. */
export type ShellAsk = (shell: string, args: readonly string[], timeoutMs: number) => Promise<string>;

/** The shell runs in a group of its own without stdin, with a hard deadline (config/bind.ts starts every process). */
export const askShell: ShellAsk = (shell, args, timeoutMs) => runProbe(shell, [...args], timeoutMs, MAX_OUTPUT_CHARS);

/** The user's login shell from the account database; /bin/sh when there is none. */
export function userShell(): string {
  try {
    const { shell } = userInfo();
    return shell === null || shell === "" ? "/bin/sh" : shell;
  } catch {
    return "/bin/sh";
  }
}

export type LoginPath = {
  /** The last answer, also when it is old (an old one is asked again in the background); null before the first answer or when there was none. Never waits. */
  cached(): string | null;
  /** An answer that is not older than the time it is kept: asks the shell when needed, at most one ask at a time. */
  fresh(): Promise<string | null>;
};

export type LoginPathDeps = {
  shell?: () => string;
  ask?: ShellAsk;
  now?: () => number;
  timeoutMs?: number;
  ttlMs?: number;
  failedTtlMs?: number;
};

export function createLoginPath(deps: LoginPathDeps = {}): LoginPath {
  const { shell = userShell, ask = askShell, now = Date.now, timeoutMs = LOGIN_PATH_TIMEOUT_MS, ttlMs = LOGIN_PATH_TTL_MS, failedTtlMs = LOGIN_PATH_FAILED_TTL_MS } = deps;
  let answer: { path: string | null; at: number } | null = null;
  let asking: Promise<string | null> | null = null;
  const stale = (): boolean => answer === null || now() - answer.at >= (answer.path === null ? failedTtlMs : ttlMs);
  const askNow = (): Promise<string | null> => {
    asking ??= ask(shell(), ["-l", "-i", "-c", LOGIN_PATH_SCRIPT], timeoutMs)
      .catch(() => "")
      .then((output) => {
        answer = { path: parseLoginPath(output), at: now() };
        asking = null;
        return answer.path;
      });
    return asking;
  };
  return {
    cached(): string | null {
      if (stale()) void askNow();
      return answer?.path ?? null;
    },
    fresh: (): Promise<string | null> => (stale() ? askNow() : Promise.resolve(answer?.path ?? null)),
  };
}
