// The process table as one snapshot, and walks up it. Used to find the pane or tab a session runs in.
import { basename } from "node:path";
import type { RunCommand } from "../config/bind.js";

/** `tty` is as `ps` prints it: `ttys001` on macOS, `pts/3` on Linux, `??` or `?` without a terminal. */
export type ProcessInfo = { pid: number; ppid: number; tty: string; command: string };
export type ProcessTable = ReadonlyMap<number, ProcessInfo>;

const LINE_PATTERN = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/;
const MAX_DEPTH = 64;

export function parseProcessTable(output: string): ProcessTable {
  const table = new Map<number, ProcessInfo>();
  for (const line of output.split("\n")) {
    const match = LINE_PATTERN.exec(line);
    if (match === null) continue;
    const [, pid = "", ppid = "", tty = "", command = ""] = match;
    table.set(Number(pid), { pid: Number(pid), ppid: Number(ppid), tty, command });
  }
  return table;
}

// One read of the process table at a time per runner, and at most one queued behind it: on 2026-11-21 an overloaded
// machine made each `ps` take minutes, every poll started a new one, and thousands piled up. Callers that arrive while a
// read runs share the queued read, which starts once the running one has ended: the running one may have listed the
// processes before the caller asked, so a process started just before the call was missing from its answer (a chat that
// had just moved to a new pane was not found in it). Only this read-only query is shared; commands with side effects never are.
type Reads = { read: Promise<ProcessTable>; next: Promise<ProcessTable> | null };
const inFlight = new WeakMap<RunCommand, Reads>();
const PS_ARGS = ["-A", "-o", "pid=,ppid=,tty=,comm="];
// The queued read waits for the end of the running one only; the running one's callers get its error.
const ignore = (): void => undefined;

function startRead(run: RunCommand): Promise<ProcessTable> {
  const reads: Reads = { read: run("ps", PS_ARGS).then(parseProcessTable), next: null };
  inFlight.set(run, reads);
  // A queued read keeps the slot until it has started and taken it over, so callers in between share it too.
  const settled = (): void => {
    if (inFlight.get(run) === reads && reads.next === null) inFlight.delete(run);
  };
  void reads.read.then(settled, settled);
  return reads.read;
}

export async function readProcessTable(run: RunCommand): Promise<ProcessTable> {
  const reads = inFlight.get(run);
  if (reads === undefined) return startRead(run);
  // A queued read that could not even start frees the slot, so the next caller starts afresh.
  reads.next ??= reads.read.then(ignore, ignore).then(() => startRead(run)).finally(() => {
    if (inFlight.get(run) === reads) inFlight.delete(run);
  });
  return reads.next;
}

/** Executable name without path and without the leading dash of a login shell. */
export function commandName(info: ProcessInfo): string {
  return basename(info.command).replace(/^-/, "").toLowerCase();
}

const SHELL_NAMES: ReadonlySet<string> = new Set(["zsh", "bash", "sh"]);

/** How many direct children of `pid` are shells (not MCP servers, language servers or caffeinate). */
export function countShellChildren(table: ProcessTable, pid: number): number {
  return [...table.values()].filter((info) => info.ppid === pid && SHELL_NAMES.has(commandName(info))).length;
}

/** The process itself, then its parent, grandparent and so on, nearest first. */
export function ancestry(table: ProcessTable, pid: number): ProcessInfo[] {
  const chain: ProcessInfo[] = [];
  let current = table.get(pid);
  while (current !== undefined && chain.length < MAX_DEPTH && !chain.some((seen) => seen.pid === current?.pid)) {
    chain.push(current);
    current = table.get(current.ppid);
  }
  return chain;
}
