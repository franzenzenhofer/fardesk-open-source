// message, stop and kill: owned sessions go through the runner; terminal sessions through their tmux pane,
// inbox socket or process id.
import type { StoredAttachment } from "../../../attachments/store.js";
import { composeText, imageBlocks } from "../attachments/compose.js";
import type { RunCommand, RunWithInput } from "../../../config/bind.js";
import type { Config } from "../../../config/config.js";
import type { ClosedTarget } from "../../../contract/schema.js";
import { FardeskError } from "../../../core/errors.js";
import { confirmDelivery, outcomeOf, type MessageOutcome } from "../foreign/delivery.js";
import { INBOX_FROM_LABEL, postToInbox } from "../foreign/inbox.js";
import { GhosttyStillRunningError, type Ghostty } from "../foreign/ghostty.js";
import type { Logger } from "../../../core/log.js";
import { startedBefore } from "../foreign/processIdentity.js";
import { terminate } from "../foreign/terminate.js";
import { sendEscape, TypedWithoutEnterError } from "../foreign/tmux.js";
import type { OwnedRunner } from "../owned/types.js";
import { isProcessAlive } from "../../../core/processes.js";
import type { SessionRecord } from "../../../sessions/store.js";
import type { AgentSessions, MessageSettle } from "../../types.js";
import { createQueueWatch, queueWatchTiming, type QueueWatch } from "./queuedWatch.js";
import type { ClearTerminal } from "./clear.js";
import { clearTerminalSession, compactTerminalSession, rejectClearMessage, rejectCompactMessage } from "./clear.js";
import { setSessionModel } from "./modelSwitch.js";
import type { PlacementCache } from "./placements.js";
import { closePlacement, locate, typeIntoPlacement } from "./terminal.js";
import type { Placement, TerminalDeps } from "./terminal.js";
import { readAppended, sizeOf } from "./transcriptTail.js";

export type ActionDeps = {
  config: Pick<Config, "delivery" | "kill" | "tmuxBinary" | "claudeHomes" | "name" | "models">;
  store: AgentSessions;
  owned: OwnedRunner;
  run: RunCommand;
  runWithInput: RunWithInput;
  ghostty: Ghostty;
  log: Logger;
  /** What the typable watch found; a send tries it before looking the terminal up. */
  placements: PlacementCache;
  /** The host's decision whether a registry process is the one that wrote its file (default: asked from `ps`); the same one the registry read uses. */
  isGenuine?: (process: { pid: number; startedAt: number }) => boolean;
};

/** What the Claude runtime does to a running or stopped chat; the ids of what a chat becomes are plain strings. */
export type Actions = {
  message: (sessionId: string, text: string, attached: readonly StoredAttachment[], settle?: MessageSettle) => Promise<MessageOutcome>;
  stop: (sessionId: string) => Promise<void>;
  kill: (sessionId: string, closeTab: boolean) => Promise<ClosedTarget>;
  clear: (sessionId: string) => Promise<string>;
  compact: (sessionId: string) => Promise<void>;
  setModel: (sessionId: string, model: string | null) => Promise<void>;
  /** Stops watching queued messages (the daemon stops). */
  close: () => void;
};

export function terminalDeps(deps: ActionDeps): TerminalDeps {
  return { tmuxBinary: deps.config.tmuxBinary, run: deps.run, runWithInput: deps.runWithInput, ghostty: deps.ghostty, log: deps.log };
}

function requireComposer(record: SessionRecord): void {
  if (record.summary.replyMode !== "composer") {
    throw new FardeskError(
      "conflict",
      `session ${record.summary.id} cannot take messages from Fardesk (${record.summary.replyMode}): take it over or resume it first`,
    );
  }
}

// Typed input would answer an open permission or question dialog, so a waiting session must not get it.
export function requireNotWaiting(record: SessionRecord): void {
  const { id, waitingFor } = record.summary;
  if (waitingFor === "terminal") {
    throw new FardeskError("conflict", `session ${id} has a question open at the computer: typed text would answer it, so answer it there or take the session over`);
  }
  if (waitingFor !== null) {
    throw new FardeskError("conflict", `session ${id} is waiting for a ${waitingFor} answer: answer it before sending text`);
  }
}

// True when the text was typed into the placement's terminal; false when there is nothing to type into, or when Ghostty
// could not be driven and the inbox must take it (a pane that fails is an error: the text may be half typed). A Ghostty
// call that timed out is an error too: its osascript still runs and may type the text later, so the inbox would double it.
async function typeAtPlacement(deps: ActionDeps, record: SessionRecord, placement: Placement, text: string): Promise<boolean> {
  if (placement.kind !== "pane" && placement.kind !== "ghostty") return false;
  requireNotWaiting(record);
  if (placement.kind === "pane") return typeIntoPlacement(terminalDeps(deps), placement, text);
  try {
    return await typeIntoPlacement(terminalDeps(deps), placement, text);
  } catch (error) {
    if (error instanceof GhosttyStillRunningError) throw error;
    deps.log.warn("ghostty_type_failed_using_inbox", { sessionId: record.summary.id, automation: deps.ghostty.status(), error: (error as Error).message });
    return false;
  }
}

// The terminal the typable watch found a moment ago; when typing there fails it is forgotten and `locate` looks again.
// Not when the text is in the prompt already and only Enter failed: typed again it would stand there twice (#308).
// Nor when a Ghostty typing timed out and may still happen.
async function typeAtRemembered(deps: ActionDeps, record: SessionRecord, pid: number, text: string): Promise<boolean> {
  const remembered = deps.placements.recall(pid);
  if (remembered === null) return false;
  requireNotWaiting(record);
  try {
    if (await typeAtPlacement(deps, record, remembered, text)) return true;
  } catch (error) {
    if (error instanceof TypedWithoutEnterError || error instanceof GhosttyStillRunningError) throw error;
    deps.log.warn("remembered_terminal_failed", { sessionId: record.summary.id, error: (error as Error).message });
  }
  deps.placements.forget(pid);
  return false;
}

// tmux send-keys > Ghostty AppleScript > inbox socket.
async function deliver(deps: ActionDeps, record: SessionRecord, text: string): Promise<void> {
  // A dialog only the terminal can answer is the reason, whatever route the text would have taken.
  if (record.summary.waitingFor === "terminal") requireNotWaiting(record);
  const pid = record.process?.pid ?? null;
  if (pid !== null && (await typeAtRemembered(deps, record, pid, text))) return;
  const placement: Placement = pid === null ? { kind: "none" } : await locate(terminalDeps(deps), pid);
  if (await typeAtPlacement(deps, record, placement, text)) return;
  const socketPath = record.process?.messagingSocketPath ?? null;
  if (socketPath === null) {
    requireComposer(record);
    throw new FardeskError("conflict", `session ${record.summary.id} has no inbox and its terminal cannot be typed into: take it over or resume it first`);
  }
  requireComposer(record);
  // Claude Code feeds an inbox message into an open permission or question dialog too: its first line becomes the
  // dialog's answer and the rest (the "Attached image:" lines) is lost. A waiting session gets nothing.
  requireNotWaiting(record);
  await postToInbox({ socketPath, text, from: INBOX_FROM_LABEL });
}

/** A message a session did not take in time, by session: where its transcript stood then, so a retry sees that it arrived late. */
type Unconfirmed = { text: string; since: TranscriptMark };
/** A place in a session transcript: everything written after it is new. The file may not exist yet (`path` null). */
type TranscriptMark = { path: string | null; size: number };
type MessageDeps = ActionDeps & { unconfirmed: Map<string, Unconfirmed>; queue: QueueWatch };
/** The outcome of a send and a reader of what the transcript gained since it. */
type Sent = { outcome: MessageOutcome; readLines: () => string[] };

/** The outcome when this same text was sent before, was not confirmed in time and has reached the transcript since: sending it again would double it. */
function arrivedLate(deps: MessageDeps, sessionId: string, text: string): MessageOutcome | null {
  const earlier = deps.unconfirmed.get(sessionId);
  if (earlier?.text !== text) return null;
  const outcome = outcomeOf(linesSince(deps, sessionId, earlier.since), text);
  if (outcome !== null) deps.unconfirmed.delete(sessionId);
  return outcome;
}

/** What the transcript gained since the mark; a transcript that only appeared afterwards is new as a whole. */
function linesSince(deps: ActionDeps, sessionId: string, mark: TranscriptMark): string[] {
  const path = deps.store.find(sessionId)?.transcriptPath ?? null;
  if (path === null) return [];
  return readAppended(path, path === mark.path ? mark.size : 0);
}

async function postAndConfirm(deps: MessageDeps, record: SessionRecord, text: string): Promise<Sent> {
  const { id } = record.summary;
  const late = arrivedLate(deps, id, text);
  if (late !== null) return { outcome: late, readLines: () => [] };
  const busy = record.summary.status === "working";
  const since: TranscriptMark = { path: record.transcriptPath, size: sizeOf(record.transcriptPath) };
  await deliver(deps, record, text).catch((error: unknown) => {
    // The Ghostty typing may still happen: a retry of the same text first looks whether it arrived meanwhile.
    if (error instanceof GhosttyStillRunningError) deps.unconfirmed.set(id, { text, since });
    throw error;
  });
  const readLines = (): string[] => linesSince(deps, id, since);
  const { timeoutMs, pollMs } = deps.config.delivery;
  try {
    const outcome = await confirmDelivery({ readLines, text, timeoutMs, pollMs, busy, sessionId: id });
    deps.unconfirmed.delete(id);
    // The session now runs the message: read its registry status at once instead of at the next timer tick.
    deps.store.poll();
    return { outcome, readLines };
  } catch (error) {
    deps.unconfirmed.set(id, { text, since });
    throw error;
  }
}

/** The chat went idle and a queued message never showed: type it into the idle chat once more, like a first send. */
async function retypeQueued(deps: MessageDeps, sessionId: string, text: string): Promise<Sent> {
  return postAndConfirm(deps, deps.store.get(sessionId), text);
}

/** A message of the owner into a chat the daemon runs itself. */
export function sendOwned(owned: Pick<OwnedRunner, "send">, sessionId: string, text: string, attached: readonly StoredAttachment[]): void {
  owned.send(sessionId, composeText(text, attached), imageBlocks(attached));
}

type Outgoing = { text: string; attached: readonly StoredAttachment[]; settle: MessageSettle | undefined };

async function sendMessage(deps: MessageDeps, sessionId: string, { text, attached, settle }: Outgoing): Promise<MessageOutcome> {
  rejectClearMessage(text);
  rejectCompactMessage(text);
  const owned = deps.owned.isOwned(sessionId);
  const record = owned ? null : deps.store.get(sessionId);
  if (record === null) {
    sendOwned(deps.owned, sessionId, text, attached);
    return "delivered";
  }
  const composed = composeText(text, attached);
  const sent = await postAndConfirm(deps, record, composed);
  // "queued" is not final: Claude Code holds a mid-turn message in its process only. Watch it until it shows or the chat idles.
  if (sent.outcome === "queued") deps.queue.watch({ sessionId, text: composed, readLines: sent.readLines, settle: settle ?? ((): void => undefined) });
  return sent.outcome;
}

async function stopSession(deps: ActionDeps, sessionId: string): Promise<void> {
  if (deps.owned.isOwned(sessionId)) {
    await deps.owned.interrupt(sessionId);
    return;
  }
  const { process } = deps.store.get(sessionId);
  // The registry names a pane without its server; the process tree knows which tmux server really holds it.
  const placement = process === null ? null : await locate(terminalDeps(deps), process.pid);
  if (placement?.kind === "pane") {
    await sendEscape({ tmuxBinary: deps.config.tmuxBinary, pane: placement.pane, socket: placement.socket, run: deps.run });
    return;
  }
  if (placement?.kind === "ghostty") {
    await deps.ghostty.escape(placement.terminalId);
    return;
  }
  // The registry's pane id alone is never typed into: ids like %3 repeat on every tmux server, and Escape would go to
  // the pane of that id on the default server, maybe another chat (#309).
  const pane = process?.tmux ?? null;
  if (pane === null) {
    throw new FardeskError("unsupported", `session ${sessionId} is not owned and does not run in tmux: it cannot be stopped, only killed or taken over`);
  }
  throw new FardeskError("unsupported", `session ${sessionId} names tmux pane ${pane}, but its tmux server was not found, so no Escape was sent: stop it at the computer, kill it or take it over`);
}

const startedBeforeEntry = async (process: { pid: number; startedAt: number }): Promise<boolean> => startedBefore(process.pid, process.startedAt);

async function killSession(deps: ActionDeps, sessionId: string, closeTab: boolean): Promise<ClosedTarget> {
  if (deps.owned.isOwned(sessionId)) {
    await deps.owned.stop(sessionId);
    deps.store.refresh();
    return "none";
  }
  const { process } = deps.store.get(sessionId);
  if (process === null) throw new FardeskError("conflict", `session ${sessionId} has already ended`);
  const placement: Placement = closeTab ? await locate(terminalDeps(deps), process.pid) : { kind: "none" };
  await terminate({ pid: process.pid, signal: "SIGTERM", ...deps.config.kill, isAlive: isProcessAlive, isGenuine: async () => (deps.isGenuine ?? startedBeforeEntry)(process) });
  const closed = await closePlacement(terminalDeps(deps), placement);
  deps.store.refresh();
  return closed;
}

function clearDeps(deps: ActionDeps): ClearTerminal {
  return { terminal: terminalDeps(deps), claudeHomes: deps.config.claudeHomes, machineName: deps.config.name, requireNotWaiting };
}

async function clearSession(deps: ActionDeps, sessionId: string): Promise<string> {
  if (deps.owned.isOwned(sessionId)) {
    const next = await deps.owned.clear(sessionId);
    deps.store.refresh();
    return next;
  }
  const terminal = clearDeps(deps);
  const next = await clearTerminalSession(terminal, deps.store.get(sessionId));
  deps.store.refresh();
  return next;
}

async function compactSession(deps: ActionDeps, sessionId: string): Promise<void> {
  if (!deps.owned.isOwned(sessionId)) {
    const record = deps.store.get(sessionId);
    if (record.summary.status !== "ended") {
      await compactTerminalSession(clearDeps(deps), record);
      deps.store.refresh();
      return;
    }
    await deps.owned.resume(sessionId);
  }
  await deps.owned.compact(sessionId);
  deps.store.refresh();
}

/** An ended chat's queue went with it: its watched messages are lost. */
async function killAndUnwatch(deps: MessageDeps, sessionId: string, closeTab: boolean): Promise<ClosedTarget> {
  const closed = await killSession(deps, sessionId, closeTab);
  deps.queue.endSession(sessionId, "the chat was ended");
  return closed;
}

function messageDepsOf(deps: ActionDeps): MessageDeps {
  const base = { ...deps, unconfirmed: new Map<string, Unconfirmed>() };
  const queue: QueueWatch = createQueueWatch({
    statusOf: (sessionId) => deps.store.find(sessionId)?.summary.status ?? null,
    poll: () => { deps.store.poll(); },
    retype: async (sessionId, text) => retypeQueued({ ...base, queue }, sessionId, text),
    now: Date.now,
    log: deps.log,
    timing: queueWatchTiming(deps.config.delivery.pollMs),
  });
  return { ...base, queue };
}

export function createActions(deps: ActionDeps): Actions {
  const messaging = messageDepsOf(deps);
  return {
    message: async (sessionId, text, attached, settle) => sendMessage(messaging, sessionId, { text, attached, settle }),
    stop: async (sessionId) => stopSession(deps, sessionId),
    kill: async (sessionId, closeTab) => killAndUnwatch(messaging, sessionId, closeTab),
    clear: async (sessionId) => clearSession(deps, sessionId),
    compact: async (sessionId) => compactSession(deps, sessionId),
    setModel: async (sessionId, model) => setSessionModel(deps, sessionId, model),
    close: (): void => { messaging.queue.close(); },
  };
}
