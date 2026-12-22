import { randomUUID } from "node:crypto";
import type { RunCommand, RunWithInput } from "../../../config/bind.js";
import { FardeskError } from "../../../core/errors.js";
import { assertSandboxTmux, sandboxAllowsDefaultServer, sandboxAllowsSocket } from "../../../core/sandbox.js";
import { mapLimited } from "../../../core/limited.js";
import { ancestry } from "../../../core/processTree.js";
import type { ProcessTable } from "../../../core/processTree.js";
import { acceptingSockets, listTmuxSockets, PROBE_CONCURRENCY } from "./tmuxSockets.js";

const PANE_PATTERN = /^[A-Za-z0-9_.:@%$-]+$/;
const ESCAPE_KEY = "Escape";
const ENTER_KEY = "Enter";
const ARROW_KEYS = { up: "Up", down: "Down" } as const;
const PANE_FORMAT = "#{pane_pid} #{pane_id}";
const PANE_LINE = /^(\d+) (%\d+)$/;

/** A pane and the server it lives on: pane ids like `%3` are only unique per server. `socket` null = the default server. */
export type PaneRef = { pane: string; socket: string | null; panePid: number };

export type TmuxOptions = {
  tmuxBinary: string;
  pane: string;
  /** Socket path of the server holding the pane (`tmux -S`); null for the default server. */
  socket?: string | null;
  run: RunCommand;
};

export type SendEscapeOptions = TmuxOptions;

function validPane(pane: string): string {
  if (!PANE_PATTERN.test(pane) || pane.startsWith("-")) throw new FardeskError("invalid_request", `invalid tmux pane target: ${pane}`);
  return pane;
}

const serverArgs = (socket: string | null | undefined): string[] => (socket === null || socket === undefined ? [] : ["-S", socket]);

async function tmux(options: TmuxOptions, args: string[], action: string): Promise<string> {
  assertSandboxTmux(options.tmuxBinary, options.socket);
  try {
    return await options.run(options.tmuxBinary, [...serverArgs(options.socket), ...args]);
  } catch (error) {
    throw new FardeskError("unsupported", `tmux pane ${options.pane} is not reachable (${action}): ${(error as Error).message}`);
  }
}

/** The last write queued for each pane (by server and pane id); it never rejects, so the next one always runs. */
const writers = new Map<string, Promise<void>>();

/**
 * One writer per pane (#308): `work` starts once every earlier write into the same pane has ended, so the text and the
 * Enter of one message never get another message's keys in between. Every tmux call has its deadline
 * (config/bind.ts), so a hanging tmux holds the queue no longer than that, and the queue goes on after a failure.
 */
async function asWriter<T>(options: TmuxOptions, work: () => Promise<T>): Promise<T> {
  const key = `${options.socket ?? ""}\n${options.pane}`;
  const result = (writers.get(key) ?? Promise.resolve()).then(work);
  const done = result.then(() => undefined, () => undefined);
  writers.set(key, done);
  void done.then(() => {
    if (writers.get(key) === done) writers.delete(key);
  });
  return result;
}

export async function sendEscape(options: SendEscapeOptions): Promise<void> {
  const pane = validPane(options.pane);
  await asWriter(options, async () => tmux(options, ["send-keys", "-t", pane, ESCAPE_KEY], "send Escape"));
}

/** Types `text` as keystrokes without pressing Enter (a dialog that takes a number key selects on the key alone). */
export async function sendLiteral(options: TmuxOptions & { text: string }): Promise<void> {
  const pane = validPane(options.pane);
  await asWriter(options, async () => tmux(options, ["send-keys", "-t", pane, "-l", "--", options.text], "type keys"));
}

/**
 * The text the pane shows right now (its visible screen); with `linesAbove`, that many lines of its history above it
 * first (fewer when the history holds fewer, none on the alternate screen). Read-only.
 */
export async function capturePane(options: TmuxOptions & { linesAbove?: number }): Promise<string> {
  const { linesAbove = 0 } = options;
  if (!Number.isSafeInteger(linesAbove) || linesAbove < 0) throw new FardeskError("invalid_request", `invalid number of lines above the screen: ${linesAbove}`);
  const history = linesAbove > 0 ? ["-S", `-${linesAbove}`] : [];
  return tmux(options, ["capture-pane", "-p", ...history, "-t", validPane(options.pane)], "read the screen");
}

export async function sendEnter(options: TmuxOptions): Promise<void> {
  const pane = validPane(options.pane);
  await asWriter(options, async () => tmux(options, ["send-keys", "-t", pane, ENTER_KEY], "press Enter"));
}

/** One arrow key: moves the pointer of a dialog whose options have no numbers. */
export async function sendArrow(options: TmuxOptions, direction: keyof typeof ARROW_KEYS): Promise<void> {
  const pane = validPane(options.pane);
  await asWriter(options, async () => tmux(options, ["send-keys", "-t", pane, ARROW_KEYS[direction]], "press an arrow key"));
}

async function panesOfServer(options: { tmuxBinary: string; run: RunCommand }, socket: string | null): Promise<PaneRef[]> {
  let listing: string;
  try {
    listing = await options.run(options.tmuxBinary, [...serverArgs(socket), "list-panes", "-a", "-F", PANE_FORMAT]);
  } catch {
    return [];
  }
  const panes: PaneRef[] = [];
  for (const line of listing.split("\n")) {
    const match = PANE_LINE.exec(line.trim());
    if (match?.[1] !== undefined && match[2] !== undefined) panes.push({ pane: match[2], socket, panePid: Number(match[1]) });
  }
  return panes;
}

/** Every pane of every tmux server of this user (default server first, then each socket found on disk). */
export async function listAllPanes(options: { tmuxBinary: string; run: RunCommand }): Promise<PaneRef[]> {
  const uid = process.getuid?.() ?? 0;
  const candidates = listTmuxSockets(process.env, uid).filter(sandboxAllowsSocket);
  // Bounded: the folder keeps a socket file for every server that ever ran, and each probe or tmux call holds descriptors.
  const sockets = await acceptingSockets(candidates);
  // Under the test sandbox the real default server (where the test runner itself may live) is never looked at.
  const servers: (string | null)[] = sandboxAllowsDefaultServer(options.tmuxBinary) ? [null, ...sockets] : sockets;
  const found = await mapLimited(servers, PROBE_CONCURRENCY, async (socket) => panesOfServer(options, socket));
  return found.flat();
}

/** The pane whose shell is `pid` or one of its ancestors (nearest first), or null when the process runs outside tmux. */
export function paneOf(panes: PaneRef[], table: ProcessTable, pid: number): PaneRef | null {
  for (const process of ancestry(table, pid)) {
    const pane = panes.find((candidate) => candidate.panePid === process.pid);
    if (pane !== undefined) return pane;
  }
  return null;
}

const LAST_CONTROL_CODE = 0x1f;
const DELETE_CODE = 0x7f;

/** A newline, tab, Escape, Ctrl-C...: typed with send-keys these act as keys, so such text has to go in as a paste. */
function hasControlCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code <= LAST_CONTROL_CODE || code === DELETE_CODE) return true;
  }
  return false;
}

/**
 * Longer than this, a text goes in as one bracketed paste even on one line. Typed keys reach the agent in terminal reads
 * of about 1 KB; Claude Code took the first read of a 1,247-character message as a paste and the rest as keys, so the
 * message was cut inside a word ("ac" / "tually") and the phone could not find its own message in the chat (#266).
 */
export const PASTE_ABOVE_CHARACTERS = 256;

/**
 * The text is in the agent's prompt, but Enter could not be pressed, also not a second time. Whoever sends must not type
 * the text again (#308): it would stand twice in the prompt.
 */
export class TypedWithoutEnterError extends FardeskError {
  constructor(pane: string, why: string) {
    super("unsupported", `the text was typed into tmux pane ${pane}, but Enter could not be pressed, so it waits there unsent: ${why}`);
  }
}

type TextOptions = TmuxOptions & { text: string; runWithInput: RunWithInput };

/** The text as one bracketed paste through a named buffer; a paste that fails deletes the buffer, which holds the whole text. */
async function pasteText(options: TextOptions, target: string): Promise<void> {
  const buffer = `fardesk-${randomUUID()}`;
  assertSandboxTmux(options.tmuxBinary, options.socket);
  const load = [...serverArgs(options.socket), "load-buffer", "-b", buffer, "-"];
  await options.runWithInput(options.tmuxBinary, load, options.text).catch((error: unknown) => {
    throw new FardeskError("unsupported", `tmux buffer could not be loaded: ${(error as Error).message}`);
  });
  try {
    await tmux(options, ["paste-buffer", "-d", "-p", "-b", buffer, "-t", target], "paste text");
  } catch (error) {
    const left = await tmux(options, ["delete-buffer", "-b", buffer], "delete the buffer").then(() => "", (deleteError: unknown) => `; ${(deleteError as Error).message}`);
    throw new FardeskError("unsupported", `${(error as Error).message}${left}`);
  }
}

/** Enter after typed text: pressed a second time when the first fails, never with the text typed again (#308). */
async function enterAfterText(options: TmuxOptions, target: string): Promise<void> {
  const press = async (): Promise<string> => tmux(options, ["send-keys", "-t", target, ENTER_KEY], "press Enter");
  await press().catch(press).catch((error: unknown) => {
    throw new TypedWithoutEnterError(target, (error as Error).message);
  });
}

/** Types `text` into the pane as if the user typed it, then presses Enter, as one write of the pane. Text with a control character (several lines too) or a long line goes in as one bracketed paste, so none of it acts as a key and the agent gets it whole. */
export async function sendText(options: TextOptions): Promise<void> {
  const target = validPane(options.pane);
  await asWriter(options, async () => {
    if (!hasControlCharacter(options.text) && options.text.length <= PASTE_ABOVE_CHARACTERS) {
      await tmux(options, ["send-keys", "-t", target, "-l", "--", options.text], "type text");
    } else {
      await pasteText(options, target);
    }
    await enterAfterText(options, target);
  });
}

export async function killPane(options: TmuxOptions): Promise<void> {
  await tmux(options, ["kill-pane", "-t", validPane(options.pane)], "kill pane");
}

export async function paneExists(options: TmuxOptions): Promise<boolean> {
  try {
    const listing = await options.run(options.tmuxBinary, [...serverArgs(options.socket), "list-panes", "-a", "-F", "#{pane_id}"]);
    return listing.split("\n").includes(options.pane);
  } catch {
    return false;
  }
}
