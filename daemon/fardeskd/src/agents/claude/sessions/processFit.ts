// Does the process a registry file names really run the Claude session that wrote the file? A file left behind by a
// crash can name a pid the system has given to an unrelated program since: that program is alive, but it is no session.
import { C_LOCALE_ENV, runCommandSync } from "../../../config/bind.js";
import { keepNewest } from "../../../core/keepNewest.js";
import { commandName, parseProcessTable } from "../../../core/processTree.js";
import type { ProcessInfo } from "../../../core/processTree.js";
import type { LiveProcess } from "./claudeRegistry.js";

/** The registry's start time is written a moment after the process started: a start this far apart is another process. */
export const START_TOLERANCE_MS = 120_000;
/** `ps -o lstart=` prints the start as `Wed Nov 25 10:00:00 2026`, always 24 characters. */
const LSTART_CHARS = 24;
/** Programs that run Claude Code when it is installed as a package: their name says nothing, the start time decides. */
const JS_RUNTIMES: ReadonlySet<string> = new Set(["node", "bun", "deno"]);
const PS_EXIT_NO_SUCH_PROCESS = 1;

export type ProcessFacts = { info: ProcessInfo; startedAtMs: number };
export type ReadProcessFacts = (pid: number) => ProcessFacts | null;

function looksLikeClaude(info: ProcessInfo): boolean {
  return info.command.toLowerCase().includes("claude") || JS_RUNTIMES.has(commandName(info));
}

/** The system's own start time of one process, read twice, differs by less than this. */
const SAME_START_MS = 2_000;

/**
 * The record's `procStart` is the process start as Claude Code read it from the system, in UTC (seen in 2.1.x). The
 * same text read as local time is accepted too, so a version that writes local time still fits.
 */
function startedAtProcStart(startedAtMs: number, procStart: string): boolean {
  return [Date.parse(`${procStart} UTC`), Date.parse(procStart)].some((at) => Math.abs(startedAtMs - at) <= SAME_START_MS);
}

/**
 * True when the live process is a Claude process (or a runtime for one) and it is the one the record names.
 * A record with `procStart` names the process exactly. `startedAt` alone is when the SESSION started: close to the
 * process start for a chat that got its prompt at once, but minutes later for a chat that waited at an empty prompt
 * (#228: such a chat was dropped as "not this process" and showed as ended while it ran).
 */
export function fitsRegistryRecord(facts: ProcessFacts | null, record: Pick<LiveProcess, "startedAt" | "procStart">): boolean {
  if (facts === null || !looksLikeClaude(facts.info)) return false;
  if (typeof record.procStart === "string" && startedAtProcStart(facts.startedAtMs, record.procStart)) return true;
  return Math.abs(facts.startedAtMs - record.startedAt) <= START_TOLERANCE_MS;
}

function isNoSuchProcess(error: unknown): boolean {
  return (error as { status?: unknown }).status === PS_EXIT_NO_SUCH_PROCESS;
}

/**
 * `ps` is asked in the C locale (`lstart` is words, "Tue Dec  1 ...", and in the machine's own language they are no
 * date) and in UTC. `lstart` carries no zone: `ps` prints it in the zone of the computer as it is now, while this
 * process keeps the zone it started in. After the computer changed its zone the two differ, and a start read as local
 * time is off by that difference (2026-12-12: every running chat counted as ended until the daemon was started again).
 */
const PS_ENV: NodeJS.ProcessEnv = { ...C_LOCALE_ENV, TZ: "UTC" };

/** The start `ps` printed under `PS_ENV` (`Wed Nov 25 10:00:00 2026`) as a moment: read as UTC, never as local time. */
export function psStartMs(lstart: string): number {
  return Date.parse(`${lstart.trim()} UTC`);
}

/** One `ps` read of one pid; null when the pid is not running. Any other failure (no `ps`) is loud. */
export function readProcessFacts(pid: number): ProcessFacts | null {
  let output: string;
  try {
    output = runCommandSync("ps", ["-o", "lstart=,pid=,ppid=,tty=,comm=", "-p", String(pid)], PS_ENV);
  } catch (error) {
    if (isNoSuchProcess(error)) return null;
    throw error;
  }
  const line = output.split("\n").find((row) => row.trim() !== "");
  if (line === undefined) return null;
  const info = parseProcessTable(line.slice(LSTART_CHARS)).get(pid);
  const startedAtMs = psStartMs(line.slice(0, LSTART_CHARS));
  return info === undefined || Number.isNaN(startedAtMs) ? null : { info, startedAtMs };
}

/** Far more Claude processes than run at once on one machine. */
export const MAX_VERIFIED_PROCESSES = 1000;

/**
 * The check the store hands to the registry read. A process that fit once keeps fitting (its start never changes),
 * so each live session costs one `ps` for its whole life, not one per poll.
 */
export function createClaudeProcessCheck(read: ReadProcessFacts = readProcessFacts): (process: LiveProcess) => boolean {
  const verified = new Set<string>();
  return (process) => {
    const key = `${process.pid}:${process.startedAt}`;
    if (verified.has(key)) return true;
    const fits = fitsRegistryRecord(read(process.pid), process);
    if (fits) {
      verified.add(key);
      // Ended processes are never named again: the oldest go, and one still running costs one more `ps`.
      keepNewest(verified, MAX_VERIFIED_PROCESSES);
    }
    return fits;
  };
}
