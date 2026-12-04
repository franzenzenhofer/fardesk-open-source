import { READ_ONLY_CAPABILITIES } from "../chatFacts.js";
import type { AgentDescriptor } from "../types.js";

/** The refusal for what a pi chat started in a terminal cannot do: pi has no route into a running terminal. */
export const PI_READ_ONLY_MESSAGE = "pi chats started in a terminal are read only";

/**
 * pi: every pi chat is listed, read and live. The chats Fardesk starts itself (`agents.pi.rpc`, which follows `agents.pi.enabled` unless set, and only where the pi command answers) can also
 * be started, written to, interrupted, ended and resumed; which of those a chat has right now is its own `capabilities`.
 */
export const piDescriptor: AgentDescriptor = {
  id: "pi",
  displayName: "Pi",
  capabilities: [...READ_ONLY_CAPABILITIES, "start", "message", "interrupt", "end", "resume"],
  resumeCommand: "pi --session {id}",
  symbol: "terminal",
  readOnlyMessage: PI_READ_ONLY_MESSAGE,
};
