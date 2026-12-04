import { READ_ONLY_CAPABILITIES } from "../chatFacts.js";
import type { AgentDescriptor } from "../types.js";

/** The text Codex chats are refused with while Fardesk cannot run Codex here (not installed, or `codex.start` off): kept word for word, the app and the tests quote it. */
export const CODEX_READ_ONLY_MESSAGE = "Codex sessions are read only in Fardesk";

/** The refusal when Fardesk can run Codex here but not this chat: a Codex process Fardesk did not start holds it (a terminal), or it has not been resumed in Fardesk. */
export const CODEX_HELD_MESSAGE = "Fardesk can only read this Codex chat while another Codex process (for example a terminal) holds it. Resume it here once that process ends";

/**
 * Codex: every chat is listed, read and live; Fardesk writes only its own label (the name). Where the Codex command is
 * installed and `codex.start` is on, chats Fardesk runs itself (`codex exec`, one process per turn) can also be started,
 * written to, interrupted, ended and resumed; which of those a chat has right now is its own `capabilities`. Where
 * `codex.appServer` is on for a recorded Codex version, those chats run through `codex app-server` and their approvals
 * and questions are answered from the phone (`approve`, `answer`).
 */
export const codexDescriptor: AgentDescriptor = {
  id: "codex",
  displayName: "Codex",
  capabilities: [...READ_ONLY_CAPABILITIES, "start", "message", "interrupt", "end", "resume", "approve", "answer"],
  resumeCommand: "codex resume {id}",
  readOnlyMessage: CODEX_READ_ONLY_MESSAGE,
};
