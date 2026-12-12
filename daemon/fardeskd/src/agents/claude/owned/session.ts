import { query, type Options, type PermissionResult, type Query, type SDKMessage, type UserDialogRequest, type UserDialogResult } from "@anthropic-ai/claude-agent-sdk";
import { SUPPORTED_DIALOG_KINDS } from "../../../permissions/dialogs.js";
import { FardeskError } from "../../../core/errors.js";
import { oncePerKey } from "../../../core/inFlight.js";
import type { Logger } from "../../../core/log.js";
import { withTimeout } from "../foreign/timing.js";
import { createDeferred, type Deferred } from "./deferred.js";
import { createInputQueue, SESSION_ENDING, userMessage, type InputQueue } from "./inputQueue.js";
import type { OwnedImage } from "./types.js";

export type PermissionAsk = (
  sessionId: string,
  toolName: string,
  input: Record<string, unknown>,
  /** `toolUseId`: the tool call Claude Code asks about (ticket 249: the request row names it). `signal`: Claude Code withdrew the question (an interrupted turn). */
  ask: { suggestions: unknown; toolUseId: string | undefined; signal: AbortSignal },
) => Promise<PermissionResult>;

/** Holds a Claude Code dialog until the phone answers it; resolves with what Claude Code gets back (`cancelled` when unanswered or unknown). */
export type DialogAsk = (sessionId: string, request: UserDialogRequest, signal: AbortSignal) => Promise<UserDialogResult>;

export type SessionDeps = {
  /** Known for resumed sessions and for new ones started under a fixed id; null for new ones without (learned from system/init). */
  sessionId: string | null;
  /** A new chat under a fixed id: `ready` waits until Claude Code answered the start handshake, so a claude that cannot run fails the start. */
  confirmsStart?: true;
  options: Omit<Options, "canUseTool" | "onUserDialog" | "supportedDialogKinds">;
  askPermission: PermissionAsk;
  askDialog: DialogAsk;
  log: Logger;
  onEnd(): void;
  /** The conversation was replaced (/clear): the session continues under a new id. */
  onReset(previousId: string, newId: string): void;
};

export type RunningSession = {
  ready: Promise<string>;
  id(): string | null;
  busy(): boolean;
  push(text: string, images?: OwnedImage[]): void;
  interrupt(timeoutMs: number): Promise<void>;
  /** Types /clear into the running session; resolves with the new session id once Claude Code reports the reset. */
  clear(timeoutMs: number): Promise<string>;
  /** Types /compact into the running session; resolves once Claude Code reports the compact boundary. */
  compact(timeoutMs: number): Promise<void>;
  /** Switches the model of the following turns inside the running session (null: Claude Code's default model). Nothing is typed, so the user's own settings stay as they are. */
  setModel(model: string | null, timeoutMs: number): Promise<void>;
  close(): Promise<void>;
};

export const CLEAR_COMMAND = "/clear";
export const COMPACT_COMMAND = "/compact";

type Tracker = { id: string | null; pendingTurns: number; closing: boolean; reset: Deferred<string> | null; compacted: Deferred<null> | null };

// /clear: Claude Code sends a conversation_reset frame, but its `new_conversation_id` is NOT the id the new
// transcript is written under (observed 2026-11-16, claude 2.x): the id is the `session_id` of the system/init
// frame that follows. So an init frame with a different id than the one we track is the re-key signal.
function noteInit(sessionId: string, tracker: Tracker, ready: Deferred<string>, deps: SessionDeps): void {
  const previous = tracker.id;
  tracker.id = sessionId;
  ready.resolve(sessionId);
  if (previous === null || previous === sessionId) return;
  deps.onReset(previous, sessionId);
  tracker.reset?.resolve(sessionId);
  tracker.reset = null;
}

function noteMessage(message: SDKMessage, tracker: Tracker, ready: Deferred<string>, deps: SessionDeps): void {
  if (message.type === "system" && message.subtype === "init") {
    noteInit(message.session_id, tracker, ready, deps);
  } else if (message.type === "system" && message.subtype === "compact_boundary") {
    tracker.compacted?.resolve(null);
    tracker.compacted = null;
  } else if (message.type === "result") {
    tracker.pendingTurns = Math.max(0, tracker.pendingTurns - 1);
  } else if (message.type === "system" && message.subtype === "session_state_changed" && message.state === "idle") {
    // Claude Code folds a message sent mid-turn into the running turn: two pushes, one result. Only idle says the turn is over.
    tracker.pendingTurns = 0;
  }
}

async function drain(stream: Query, tracker: Tracker, ready: Deferred<string>, deps: SessionDeps): Promise<unknown> {
  try {
    for await (const message of stream) noteMessage(message, tracker, ready, deps);
    return null;
  } catch (error) {
    return error;
  }
}

function failure(error: unknown): string {
  return error instanceof Error ? error.message : "stream ended";
}

const withinTime = async <T>(work: Promise<T>, timeoutMs: number, what: string): Promise<T> =>
  withTimeout(work, timeoutMs, () => new FardeskError("conflict", `${what} did not finish within ${timeoutMs} ms`));

function openStream(deps: SessionDeps, input: InputQueue, tracker: Tracker, ready: Deferred<string>): Query {
  return query({
    prompt: input.messages,
    options: {
      ...deps.options,
      canUseTool: async (toolName, toolInput, options) =>
        deps.askPermission(tracker.id ?? (await ready.promise), toolName, toolInput, { suggestions: options.suggestions, toolUseId: options.toolUseID, signal: options.signal }),
      supportedDialogKinds: SUPPORTED_DIALOG_KINDS,
      onUserDialog: async (request, { signal }) => deps.askDialog(tracker.id ?? (await ready.promise), request, signal),
    },
  });
}

/** Called through `oncePerKey`, so one /clear runs at a time; the wait's end (also a timeout) frees the slot for the next. */
async function requestClear(input: InputQueue, tracker: Tracker, timeoutMs: number): Promise<string> {
  const reset = createDeferred<string>();
  input.push(userMessage(CLEAR_COMMAND));
  tracker.reset = reset;
  try {
    return await withinTime(reset.promise, timeoutMs, CLEAR_COMMAND);
  } finally {
    if (tracker.reset === reset) tracker.reset = null;
  }
}

/** Like requestClear: one /compact at a time. */
async function requestCompact(input: InputQueue, tracker: Tracker, timeoutMs: number): Promise<null> {
  const compacted = createDeferred<null>();
  input.push(userMessage(COMPACT_COMMAND));
  tracker.compacted = compacted;
  tracker.pendingTurns += 1;
  try {
    return await withinTime(compacted.promise, timeoutMs, COMPACT_COMMAND);
  } finally {
    if (tracker.compacted === compacted) tracker.compacted = null;
  }
}

/** A second /clear or /compact while one waits (a double tap) joins it: a second command would overwrite the first one's wait (#314). */
function typedCommands(input: InputQueue, tracker: Tracker): Pick<RunningSession, "clear" | "compact"> {
  const onceClear = oncePerKey<string>();
  const onceCompact = oncePerKey<null>();
  return {
    clear: async (timeoutMs): Promise<string> => onceClear(CLEAR_COMMAND, async () => requestClear(input, tracker, timeoutMs)),
    compact: async (timeoutMs): Promise<void> => { await onceCompact(COMPACT_COMMAND, async () => requestCompact(input, tracker, timeoutMs)); },
  };
}

async function drainUntilEnd(stream: Query, tracker: Tracker, ready: Deferred<string>, deps: SessionDeps): Promise<void> {
  const error = await drain(stream, tracker, ready, deps);
  if (error !== null && !tracker.closing) deps.log.error("owned session stream failed", { reason: failure(error) });
  ready.reject(new FardeskError("internal", `claude ended before reporting a session id: ${failure(error)}`));
  deps.onEnd();
}

/** A known id is ready at once, or (a new chat) once the handshake answered; a failed handshake leaves the rejection to the stream's end. */
function resolveKnown(stream: Query, sessionId: string, ready: Deferred<string>, confirmsStart: boolean): void {
  if (!confirmsStart) {
    ready.resolve(sessionId);
    return;
  }
  stream.initializationResult().then(() => { ready.resolve(sessionId); }, () => undefined);
}

export function createSession(deps: SessionDeps): RunningSession {
  const input = createInputQueue();
  const ready = createDeferred<string>();
  const tracker: Tracker = { id: deps.sessionId, pendingTurns: 0, closing: false, reset: null, compacted: null };
  const stream = openStream(deps, input, tracker, ready);
  if (deps.sessionId !== null) resolveKnown(stream, deps.sessionId, ready, deps.confirmsStart === true);
  const finished = drainUntilEnd(stream, tracker, ready, deps);
  return {
    ...typedCommands(input, tracker),
    ready: ready.promise,
    id: (): string | null => tracker.id,
    busy: (): boolean => tracker.pendingTurns > 0,
    push(text, images): void {
      // The close has begun: the reader may already have stopped, and a message taken now would be lost unseen (#314).
      if (tracker.closing) throw new FardeskError("conflict", SESSION_ENDING);
      input.push(userMessage(text, images));
      tracker.pendingTurns += 1;
    },
    interrupt: async (timeoutMs): Promise<void> => {
      if (tracker.pendingTurns > 0) await withinTime(stream.interrupt(), timeoutMs, "interrupt");
    },
    setModel: async (model, timeoutMs): Promise<void> => withinTime(stream.setModel(model ?? undefined), timeoutMs, "change of model"),
    close: async (): Promise<void> => {
      tracker.closing = true;
      input.close();
      stream.close();
      await finished;
    },
  };
}
