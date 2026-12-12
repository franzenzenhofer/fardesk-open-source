import { statSync } from "node:fs";
import type { Options, UserDialogRequest, UserDialogResult } from "@anthropic-ai/claude-agent-sdk";
import type { AskHandle, BrokerAnswer } from "../../../permissions/broker.js";
import { dialogChoices } from "../../../permissions/dialogs.js";
import type { PermissionMode } from "../../../contract/schema.js";
import { FardeskError } from "../../../core/errors.js";
import { programs } from "../../program.js";
import { claudeProgram } from "../program.js";
import { BYPASS_PERMISSIONS } from "../sessions/permissionMode.js";
import { toSdkResult } from "../hooks/hookReply.js";
import { claudeHomeEnv } from "./claudeEnv.js";
import type { OwnedSet } from "./ownedSet.js";
import { createSession, type RunningSession, type SessionDeps } from "./session.js";
import type { OwnedRunnerDeps } from "./runner.js";

/** Makes Claude Code send system/session_state_changed frames: the authoritative idle signal (see session.ts). */
const SESSION_STATE_ENV = "CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS";
/** The name of Claude Code's own default model: the same as no model. */
export const DEFAULT_MODEL = "default";
const SETTING_SOURCES: NonNullable<Options["settingSources"]> = ["user", "project", "local"];

/** `home`: the Claude home folder the process must write into (see claudeHomeEnv). */
export type OpenRequest = { cwd: string; home: string; model: string | null; permissionMode: PermissionMode; extra: Options; knownId: string | null };

/**
 * `bypassPermissions` only works when the SDK is told explicitly that skipping is allowed. Where `owned.allowBypass` is on,
 * every session is told so, because approving a plan may switch a running session into bypassPermissions.
 */
export function permissionOptions(mode: PermissionMode, allowBypass: boolean): Pick<Options, "permissionMode" | "allowDangerouslySkipPermissions"> {
  return mode === BYPASS_PERMISSIONS || allowBypass ? { permissionMode: mode, allowDangerouslySkipPermissions: true } : { permissionMode: mode };
}

function requireDirectory(cwd: string): void {
  if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
    throw new FardeskError("invalid_request", `cwd is not an existing directory: ${cwd}`);
  }
}

function modelOption(model: string | null): Pick<Options, "model"> {
  return model === null || model === DEFAULT_MODEL ? {} : { model };
}

const CANCELLED: UserDialogResult = { behavior: "cancelled" };

/** The answer of a broker request; when Claude Code withdraws the question (an interrupted turn), the phone's card ends too (DCB-14). */
async function answerUnlessWithdrawn(broker: OwnedRunnerDeps["broker"], sessionId: string, handle: AskHandle, signal: AbortSignal): Promise<BrokerAnswer> {
  const withdraw = (): void => { broker.cancelRequest(sessionId, handle.requestId); };
  if (signal.aborted) withdraw();
  signal.addEventListener("abort", withdraw, { once: true });
  try {
    return await handle.answer;
  } finally {
    signal.removeEventListener("abort", withdraw);
  }
}

/** A dialog of Claude Code goes to the phone as it is. Unknown kind, no answer or a withdrawn dialog: Claude Code applies its own default. */
async function askDialog(broker: OwnedRunnerDeps["broker"], sessionId: string, request: UserDialogRequest, signal: AbortSignal): Promise<UserDialogResult> {
  const choices = dialogChoices(request.dialogKind, request.payload);
  if (choices === null || signal.aborted) return CANCELLED;
  const handle = broker.askDialog({ sessionId, dialogKind: request.dialogKind, payload: request.payload, choices });
  const answer = await answerUnlessWithdrawn(broker, sessionId, handle, signal);
  return answer.state === "answered" ? { behavior: "completed", result: answer.option } : CANCELLED;
}

/** Opens a session once the request is checked and Claude Code is found (agents/program.ts); rejects when either fails, before anything starts. */
export type Opener = (request: OpenRequest) => Promise<RunningSession>;

/** `program`: the absolute path of Claude Code the lookup found (default: `claudeBinary` as configured). */
export function sessionOptions(deps: OwnedRunnerDeps, { cwd, home, model, permissionMode, extra }: OpenRequest, program: string = deps.claudeBinary): SessionDeps["options"] {
  return {
    cwd,
    pathToClaudeCodeExecutable: program,
    settingSources: SETTING_SOURCES,
    ...permissionOptions(permissionMode, deps.allowBypass),
    includePartialMessages: false,
    env: { ...claudeHomeEnv(home, process.env), [SESSION_STATE_ENV]: "1" },
    ...modelOption(model),
    ...extra,
  };
}

export function createOpener(deps: OwnedRunnerDeps, owned: OwnedSet): Opener {
  const finder = deps.programs ?? programs;
  return async (request): Promise<RunningSession> => {
    requireDirectory(request.cwd);
    return openSession(deps, owned, request, await finder.find(claudeProgram(deps.claudeBinary)));
  };
}

function openSession(deps: OwnedRunnerDeps, owned: OwnedSet, request: OpenRequest, program: string): RunningSession {
  const { cwd, knownId } = request;
  const session = createSession({
    sessionId: knownId,
    // A new chat under a fixed id (flows.start): the id is known, the start is confirmed by the handshake.
    ...(request.extra.sessionId === undefined ? {} : { confirmsStart: true as const }),
    log: deps.log,
    options: sessionOptions(deps, request, program),
    askPermission: async (sessionId, toolName, input, { suggestions, toolUseId, signal }) => {
      const handle = deps.broker.ask({ sessionId, toolName, toolInput: input, cwd, fallback: "none", ...(toolUseId === undefined ? {} : { toolUseId }) });
      return toSdkResult(await answerUnlessWithdrawn(deps.broker, sessionId, handle, signal), { toolName, toolInput: input, suggestions });
    },
    askDialog: async (sessionId, dialog, signal) => askDialog(deps.broker, sessionId, dialog, signal),
    onReset: (previousId, newId): void => {
      deps.broker.cancelSession(previousId);
      owned.rekey(previousId, newId);
    },
    onEnd: (): void => {
      const id = session.id();
      if (id === null) return;
      deps.broker.cancelSession(id);
      owned.remove(id, session);
    },
  });
  return session;
}
