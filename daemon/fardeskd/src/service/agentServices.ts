// The service actions that reach into a coding agent: each finds the agent that owns the session and calls its action.
// What an agent cannot do never gets here (the capability gate in front of the services refuses it first).
import type { StartOutcome } from "../agents/types.js";
import type { Agents } from "../agents/runtime.js";
import type { AgentActions, AgentAnswers } from "../agents/types.js";
import type { AttachmentStore } from "../attachments/store.js";
import type { MessageOutcome } from "../feed/messageOutcome.js";
import type { GhosttyAutomation, MachineHealth, NewSessionRequest, ScreenDialogResult } from "../contract/schema.js";
import { workFolder } from "../config/workFolder.js";
import { errorFields } from "../core/errorFields.js";
import { FardeskError } from "../core/errors.js";
import type { Logger } from "../core/log.js";
import type { Broker } from "../permissions/broker.js";
import { coldMessages, type ColdActions, type ColdRelease, type ColdWiring } from "./coldMessages.js";
import type { ActionResult, Services } from "./types.js";

export type AgentServices = Pick<Services, "message" | "stop" | "kill" | "clear" | "compact" | "setModel" | "resume" | "takeover" | "fork" | "newSession" | "openInTerminal" | "decide" | "answer" | "chat" | "screenDialog" | "answerScreenDialog">;

/** The action `method` of the agent that owns the session; `not_found` for a session nobody knows, `unsupported` for an action the agent lacks. */
function actionOf<K extends keyof AgentActions>(agents: Agents, sessionId: string, method: K): NonNullable<AgentActions[K]> {
  const owner = agents.owner(sessionId);
  if (owner === undefined) throw new FardeskError("not_found", `no session ${sessionId}`);
  const action = owner.runtime.actions[method];
  if (action === undefined) throw new FardeskError("unsupported", owner.descriptor.readOnlyMessage);
  return action;
}

/** What answers a request when the agent has no way of its own: the broker. */
function brokerAnswers(broker: Broker): AgentAnswers {
  return {
    decide: (sessionId, requestId, decision, message): Promise<void> => { broker.decide(sessionId, requestId, decision, message); return Promise.resolve(); },
    answer: (sessionId, requestId, option, details): Promise<void> => { broker.answer(sessionId, requestId, option, details); return Promise.resolve(); },
    chat: (sessionId, requestId, message): Promise<void> => { broker.chat(sessionId, requestId, message); return Promise.resolve(); },
  };
}

const resultOf = async (id: Promise<string | StartOutcome>): Promise<ActionResult> => {
  const outcome = await id;
  return typeof outcome === "string" ? { sessionId: outcome } : outcome;
};

const sameId = async (sessionId: string, done: Promise<void>): Promise<ActionResult> => {
  await done;
  return { sessionId };
};

/**
 * A new chat with the named agent (else the default one). One check for every agent, before any process starts: the
 * folder is a folder on this computer, with "~" written out (#238). A start that fails is logged with agent and folder.
 */
async function newSession(agents: Agents, request: NewSessionRequest, log: Logger | undefined): Promise<ActionResult> {
  const { runtime, descriptor } = agents.forStart(request.agent);
  if (runtime.actions.start === undefined) throw new FardeskError("unsupported", descriptor.readOnlyMessage);
  try {
    return await resultOf(runtime.actions.start({ ...request, cwd: workFolder(request.cwd) }));
  } catch (error) {
    log?.warn("session_start_failed", { agent: descriptor.id, cwd: request.cwd, ...errorFields(error) });
    throw error;
  }
}

/** What carries out the answer to a cold question: the actions of the agent that owns the chat, and its attachments. */
const releaseOf = (agents: Agents, attachments: AttachmentStore): ColdRelease => ({
  actions: (sessionId): ColdActions => ({
    message: actionOf(agents, sessionId, "message"), clear: actionOf(agents, sessionId, "clear"),
    compact: actionOf(agents, sessionId, "compact"), resume: actionOf(agents, sessionId, "resume"),
  }),
  attached: (sessionId, ids) => attachments.resolve(sessionId, ids),
});

type MadeFrom = (sessionId: string, id: Promise<string | StartOutcome>) => Promise<ActionResult>;

/** The action's result; a chat under a new id joins the family of the chat it was made from. */
const madeFromOf = (derived: AgentServiceExtras["derived"]): MadeFrom => async (sessionId, id) => {
  const result = await resultOf(id);
  if (result.sessionId !== sessionId) derived?.(result.sessionId, sessionId);
  return result;
};

export type AgentServiceExtras = {
  /** The question before a message re-reads a cold chat (#237); absent: every message goes out at once. */
  cold?: ColdWiring | undefined;
  /** Where a failed start is written (#238). */
  log?: Logger | undefined;
  /** A chat was made from another one under a new id (fork, resume, takeover, clear): it joins that chat's family (#242). */
  derived?: ((childId: string, parentId: string) => void) | undefined;
};

export function agentServices(agents: Agents, broker: Broker, attachments: AttachmentStore, extras: AgentServiceExtras = {}): AgentServices {
  const { cold, log, derived } = extras;
  const answersOf = (sessionId: string): AgentAnswers => agents.owner(sessionId)?.runtime.answers ?? brokerAnswers(broker);
  const gate = cold === undefined ? null : coldMessages(broker, cold, releaseOf(agents, attachments));
  const madeFrom = madeFromOf(derived);
  return {
    async message(sessionId, text, attachmentIds = [], { clientMessageId, sender, settle } = {}): Promise<MessageOutcome> {
      const message = actionOf(agents, sessionId, "message");
      const attached = attachments.resolve(sessionId, attachmentIds);
      const held = { text, attachmentIds, ...(clientMessageId === undefined ? {} : { clientMessageId }), ...(sender === undefined ? {} : { sender }) };
      if (gate?.hold(sessionId, held) === true) return "queued";
      return message(sessionId, text, attached, settle);
    },
    stop: async (sessionId) => actionOf(agents, sessionId, "interrupt")(sessionId),
    kill: async (sessionId, closeTab = false) => actionOf(agents, sessionId, "end")(sessionId, closeTab),
    clear: async (sessionId) => madeFrom(sessionId, actionOf(agents, sessionId, "clear")(sessionId)),
    compact: async (sessionId) => sameId(sessionId, actionOf(agents, sessionId, "compact")(sessionId)),
    setModel: async (sessionId, model) => sameId(sessionId, actionOf(agents, sessionId, "setModel")(sessionId, model)),
    resume: async (sessionId) => madeFrom(sessionId, actionOf(agents, sessionId, "resume")(sessionId)),
    takeover: async (sessionId) => madeFrom(sessionId, actionOf(agents, sessionId, "takeover")(sessionId)),
    fork: async (sessionId) => madeFrom(sessionId, actionOf(agents, sessionId, "fork")(sessionId)),
    openInTerminal: async (sessionId) => resultOf(actionOf(agents, sessionId, "openInTerminal")(sessionId)),
    newSession: async (request) => newSession(agents, request, log),
    decide: async (sessionId, requestId, decision, message) => answersOf(sessionId).decide(sessionId, requestId, decision, message),
    answer: async (sessionId, requestId, option, details) => answersOf(sessionId).answer(sessionId, requestId, option, details),
    chat: async (sessionId, requestId, message) => answersOf(sessionId).chat(sessionId, requestId, message),
    ...screenDialogServices(agents),
  };
}

const NO_SCREEN_DIALOGS = "this chat's agent cannot show its dialogs on the phone: answer at the computer";

/** Feature "screen-dialogs" (#255): only an agent that reads its terminals has them; any other answers in words. */
function screenDialogServices(agents: Agents): Pick<Services, "screenDialog" | "answerScreenDialog"> {
  const answersOf = (sessionId: string): Partial<AgentAnswers> => {
    const owner = agents.owner(sessionId);
    if (owner === undefined) throw new FardeskError("not_found", `no session ${sessionId}`);
    return owner.runtime.answers ?? {};
  };
  return {
    screenDialog: async (sessionId): Promise<ScreenDialogResult> => {
      const read = answersOf(sessionId).screenDialog;
      return read === undefined ? { shown: false, reason: NO_SCREEN_DIALOGS } : read(sessionId);
    },
    answerScreenDialog: async (sessionId, id, digit): Promise<void> => {
      const answer = answersOf(sessionId).answerScreenDialog;
      if (answer === undefined) throw new FardeskError("unsupported", NO_SCREEN_DIALOGS);
      await answer(sessionId, id, digit);
    },
  };
}

/** The services that reach the terminals and hooks of the agents: probe the terminal consent, repair what the agents need installed. */
export function agentChecks(agents: Agents, health: () => MachineHealth): Pick<Services, "ghosttyProbe" | "repairHooks"> {
  const { started } = agents;
  return {
    ghosttyProbe: async (): Promise<GhosttyAutomation> => (await started.find((agent) => agent.runtime.probeTerminal !== undefined)?.runtime.probeTerminal?.()) ?? "unknown",
    repairHooks: (): MachineHealth => ({ ...health(), homesWithoutHooks: started.flatMap((agent) => agent.runtime.repair?.() ?? []) }),
  };
}
