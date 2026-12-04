import { CAPABILITIES } from "../types.js";
import type { AgentDescriptor } from "../types.js";

/** Claude Code: everything Fardesk can do with a coding agent. */
export const claudeDescriptor: AgentDescriptor = {
  id: "claude",
  displayName: "Claude",
  capabilities: CAPABILITIES,
  resumeCommand: "claude --resume {id}",
  readOnlyMessage: "Claude sessions are read only in Fardesk",
};
