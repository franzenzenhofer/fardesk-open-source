// Ghostty (macOS) through its AppleScript dictionary: find the terminal that holds a session's process, type into it, close it.
// Only a terminal whose tty or process belongs to the session's own claude process is ever matched or touched.
import type { RunCommand } from "../../../config/bind.js";
import type { GhosttyAutomation } from "../../../contract/schema.js";
import { FardeskError } from "../../../core/errors.js";
import type { Logger } from "../../../core/log.js";
import { assertSandboxPath } from "../../../core/sandbox.js";
import { installScripts } from "./ghosttyScripts.js";
import { readScreenFile } from "./screenFile.js";
import { withTimeout } from "./timing.js";
import { ancestry, commandName, readProcessTable } from "../../../core/processTree.js";
import type { ProcessTable } from "../../../core/processTree.js";

const GHOSTTY_PROCESS = "ghostty";
const DENIED_PATTERN = /-1743|not authorized to send apple events/i;
const NO_TTY = new Set(["??", "?", "-", ""]);
const FIELDS = 4;

export type GhosttyTerminal = { id: string; tty: string; pid: number; cwd: string };

export type GhosttyOptions = {
  stateDir: string;
  osascriptBinary: string;
  run: RunCommand;
  log: Logger;
  /** How long a terminal listing is reused (the match cache). */
  cacheMs: number;
  /** A reply must not hang on an unanswered consent dialog. */
  timeoutMs: number;
  now: () => number;
  /** This machine's name, for the words that say where to click Allow. */
  machineName: string;
  /** After a call ran into an unanswered consent dialog, no new osascript starts for this long (only a probe does). */
  pendingBackoffMs?: number;
};

/** The macOS dialog a first AppleScript call to Ghostty raises; the daemon runs as `node`. */
export const CONSENT_DIALOG = '"node" wants access to control "Ghostty"';
const DEFAULT_PENDING_BACKOFF_MS = 60_000;

/** What to do about the consent dialog, in the words the owner sees (error texts, the phone's notice). */
export function consentHint(machineName: string): string {
  return `macOS asks ${CONSENT_DIALOG}: click Allow on ${machineName}, or allow it ahead in System Settings > Privacy & Security > Automation > node > Ghostty`;
}

export type Ghostty = {
  status(): GhosttyAutomation;
  /** True when `pid` runs below a Ghostty process: only then is Ghostty worth asking at all. */
  hosts(table: ProcessTable, pid: number): boolean;
  /** The terminal holding `pid`, or null. Rejects with the osascript error; a denied Automation consent sets the status to denied. */
  find(table: ProcessTable, pid: number): Promise<GhosttyTerminal | null>;
  type(terminalId: string, text: string): Promise<void>;
  /** Puts the text in without pressing Enter. */
  paste(terminalId: string, text: string): Promise<void>;
  /** Presses Escape in the terminal (closes a dialog there without an answer). */
  escape(terminalId: string): Promise<void>;
  /** Presses one key by Ghostty's name for it ("digit1", "enter"), and nothing else. */
  press(terminalId: string, key: string): Promise<void>;
  /** The text on the terminal's screen right now (through a temporary file whose path passes the clipboard, which is put back). */
  screen(terminalId: string): Promise<string>;
  close(terminalId: string): Promise<void>;
  /** Opens a new tab in the running Ghostty that runs `command` in `cwd`; resolves with the new terminal's id. */
  open(cwd: string, command: string, env: readonly string[]): Promise<string>;
  /** Lists the terminals once (this is what makes macOS ask for consent) and reports the resulting status. */
  probe(): Promise<GhosttyAutomation>;
  /** True while a Ghostty process runs on this machine. */
  running(): Promise<boolean>;
};

export function parseTerminalList(output: string): GhosttyTerminal[] {
  const terminals: GhosttyTerminal[] = [];
  for (const line of output.split("\n")) {
    const fields = line.replace(/\r$/, "").split("\t");
    const [id = "", tty = "", pid = "", ...cwd] = fields;
    if (fields.length < FIELDS || id === "" || !/^\d+$/.test(pid)) continue;
    terminals.push({ id, tty, pid: Number(pid), cwd: cwd.join("\t") });
  }
  return terminals;
}

const bareTty = (tty: string): string => tty.replace(/^\/dev\//, "");

/** The terminal of `pid`: same controlling tty first; without a tty, the terminal's foreground process is `pid` itself or one of its descendants (never an ancestor). Ambiguity gives null. */
export function matchTerminal(table: ProcessTable, pid: number, terminals: GhosttyTerminal[]): GhosttyTerminal | null {
  const own = table.get(pid);
  if (own === undefined) return null;
  const byTty = NO_TTY.has(own.tty) ? [] : terminals.filter((terminal) => bareTty(terminal.tty) === own.tty);
  if (byTty.length > 0) return byTty.length === 1 ? (byTty[0] ?? null) : null;
  const byPid = terminals.filter((terminal) => ancestry(table, terminal.pid).some((process) => process.pid === pid));
  return byPid.length === 1 ? (byPid[0] ?? null) : null;
}

export function hostedByGhostty(table: ProcessTable, pid: number): boolean {
  return ancestry(table, pid).some((process) => commandName(process) === GHOSTTY_PROCESS);
}

/** A call that ran out of time while its osascript still runs: what it was asked to do (type, close) may still happen. */
export class GhosttyStillRunningError extends FardeskError {}

type RunOptions = { force?: boolean };
type ChannelState = { automation: GhosttyAutomation; pendingUntil: number; queue: Promise<void> };

function automationAfter(error: unknown): GhosttyAutomation {
  return DENIED_PATTERN.test((error as Error).message) ? "denied" : "unknown";
}

type Settle = (automation: GhosttyAutomation) => void;

/** One osascript call. The slot stays taken until the process itself has ended, also after the caller gave up. */
async function runOnce(options: GhosttyOptions, state: ChannelState, call: { script: string; args: string[]; dialogError: () => FardeskError; release: () => void }): Promise<string> {
  const settle: Settle = (automation) => {
    // A late answer (the owner clicked) wins over "pending"; a plain failure does not undo it.
    state.automation = automation;
    if (automation !== "pending") state.pendingUntil = 0;
  };
  const work = options.run(options.osascriptBinary, [call.script, ...call.args]);
  work.then(call.release, call.release);
  work.then(() => { settle("ok"); }, (error: unknown) => { if (state.automation !== "pending" || DENIED_PATTERN.test((error as Error).message)) settle(automationAfter(error)); });
  try {
    return await withTimeout(work, options.timeoutMs, () => {
      state.automation = "pending";
      state.pendingUntil = options.now() + (options.pendingBackoffMs ?? DEFAULT_PENDING_BACKOFF_MS);
      options.log.warn("ghostty_automation_pending", { hint: consentHint(options.machineName) });
      const dialog = call.dialogError();
      return new GhosttyStillRunningError(dialog.code, dialog.message);
    });
  } catch (error) {
    if (DENIED_PATTERN.test((error as Error).message)) options.log.warn("ghostty_automation_denied", { hint: consentHint(options.machineName), error: (error as Error).message });
    throw error;
  }
}

/**
 * Runs script files with osascript, one at a time (#157): the next one starts only when the previous osascript has
 * really ended, not when its caller gave up. A call that does not answer in time most likely waits behind the macOS
 * consent dialog; then the status is "pending" and, for a while, no new osascript starts at all (each one would wait
 * behind the same dialog): callers get the dialog's words at once. A probe always runs.
 */
function createChannel(options: GhosttyOptions): { run: (script: string, args: string[], opts?: RunOptions) => Promise<string>; status: () => GhosttyAutomation } {
  const state: ChannelState = { automation: "unknown", pendingUntil: 0, queue: Promise.resolve() };
  const dialogError = (): FardeskError => new FardeskError("unsupported", `Ghostty control is not allowed on ${options.machineName} yet: ${consentHint(options.machineName)}`);
  return {
    status: () => state.automation,
    run: async (script, args, opts = {}): Promise<string> => {
      assertSandboxPath("osascript", options.osascriptBinary);
      const pending = (): boolean => opts.force !== true && state.automation === "pending" && options.now() < state.pendingUntil;
      // While the dialog is pending, answer at once: never queue behind an osascript that still hangs at it (#450).
      if (pending()) throw dialogError();
      // The place in the queue is taken before waiting, so two calls in the same moment never start two processes.
      const previous = state.queue;
      let release!: () => void;
      state.queue = new Promise<void>((resolve) => { release = resolve; });
      // The wait for the slot has the same deadline as a call: an osascript that hangs at the consent dialog for
      // minutes must not hang every reply behind it (#450). The slot itself is handed on only when that process ended.
      try {
        await withTimeout(previous, options.timeoutMs, () => dialogError());
      } catch (error) {
        void previous.then(release);
        state.automation = "pending";
        state.pendingUntil = Math.max(state.pendingUntil, options.now() + (options.pendingBackoffMs ?? DEFAULT_PENDING_BACKOFF_MS));
        throw error;
      }
      if (pending()) {
        release();
        throw dialogError();
      }
      return runOnce(options, state, { script, args, dialogError, release });
    },
  };
}

/** True while a Ghostty process runs (from `ps`, never through osascript). */
async function ghosttyRunning(run: RunCommand): Promise<boolean> {
  const table = await readProcessTable(run);
  return [...table.values()].some((process) => commandName(process) === GHOSTTY_PROCESS);
}

type Channel = ReturnType<typeof createChannel>;

/**
 * The terminal listing, reused for `cacheMs`; `run` is for scripts that change the terminals, so the listing is dropped.
 * A listing that began before a drop is not kept: it may still show a closed terminal or miss a new one (DCB-18).
 */
function createListing(options: GhosttyOptions, channel: Channel, listScript: string): { terminals: (opts?: RunOptions) => Promise<GhosttyTerminal[]>; reset: () => void } {
  let listing: { at: number; terminals: GhosttyTerminal[] } | null = null;
  let generation = 0;
  return {
    async terminals(opts?: RunOptions): Promise<GhosttyTerminal[]> {
      if (listing !== null && options.now() - listing.at < options.cacheMs) return listing.terminals;
      const started = generation;
      const fresh = parseTerminalList(await channel.run(listScript, [], opts));
      if (started === generation) listing = { at: options.now(), terminals: fresh };
      return fresh;
    },
    reset: (): void => {
      generation += 1;
      listing = null;
    },
  };
}

/** What goes into a terminal: text, with or without Enter, and single keys. */
function inputsOf(channel: Channel, scripts: ReturnType<typeof installScripts>): Pick<Ghostty, "type" | "paste" | "escape" | "press"> {
  const send = async (script: string, args: string[]): Promise<void> => { await channel.run(script, args); };
  return {
    type: async (terminalId, text) => send(scripts.type, [text, terminalId]),
    paste: async (terminalId, text) => send(scripts.paste, [text, terminalId]),
    escape: async (terminalId) => send(scripts.escape, [terminalId]),
    press: async (terminalId, key) => send(scripts.press, [key, terminalId]),
  };
}

export function createGhostty(options: GhosttyOptions): Ghostty {
  const scripts = installScripts(options.stateDir);
  const channel = createChannel(options);
  const listing = createListing(options, channel, scripts.list);
  const changing = async (script: string, args: string[]): Promise<string> => {
    listing.reset();
    return channel.run(script, args);
  };
  return {
    status: channel.status,
    hosts: hostedByGhostty,
    find: async (table, pid) => matchTerminal(table, pid, await listing.terminals()),
    ...inputsOf(channel, scripts),
    screen: async (terminalId) => readScreenFile(await channel.run(scripts.screen, [terminalId])),
    async close(terminalId): Promise<void> {
      await changing(scripts.close, [terminalId]);
    },
    open: async (cwd, command, env) => (await changing(scripts.open, [cwd, command, ...env])).trim(),
    running: async (): Promise<boolean> => ghosttyRunning(options.run),
    async probe(): Promise<GhosttyAutomation> {
      listing.reset();
      await listing.terminals({ force: true }).catch((error: unknown) => {
        options.log.warn("ghostty_probe_failed", { error: (error as Error).message });
      });
      return channel.status();
    },
  };
}
