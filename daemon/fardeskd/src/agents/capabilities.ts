// The single source of which service action needs which capability. An agent whose descriptor lacks the capability
// is refused with `unsupported` before anything runs (the gate in AA-3 reads this table).
import type { Services } from "../service/types.js";
import type { AgentActions, Capability } from "./types.js";

export const ACTION_CAPABILITY = {
  message: "message", saveAttachment: "attach", stop: "interrupt", kill: "end", decide: "approve", answer: "answer",
  chat: "question-chat", answerDialog: "dialog", resume: "resume", takeover: "takeover", fork: "fork",
  openInTerminal: "open-terminal", clear: "clear", compact: "compact", generateName: "name", setModel: "model",
} as const satisfies Partial<Record<keyof Services, Capability>>;

/** The capability each `AgentActions` method implements. */
export const METHOD_CAPABILITY = {
  start: "start", message: "message", interrupt: "interrupt", end: "end", resume: "resume", takeover: "takeover",
  fork: "fork", openInTerminal: "open-terminal", clear: "clear", compact: "compact", setModel: "model",
} as const satisfies Record<keyof AgentActions, Capability>;

/** Capabilities with no adapter method: the core answers them (broker, Fardesk's own label, the stores). */
export const CORE_CAPABILITIES: readonly Capability[] = ["list", "read", "detail", "live", "attach", "approve", "answer", "question-chat", "dialog", "name"];
