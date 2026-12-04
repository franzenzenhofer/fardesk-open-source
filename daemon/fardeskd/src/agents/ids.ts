// The ids of the two agents Fardesk ships, for the code that must refer to "the main agent" or "the read only one" (the
// contract fixtures) without naming an agent folder.
import { claudeDescriptor } from "./claude/descriptor.js";
import { codexDescriptor } from "./codex/descriptor.js";

export const MAIN_AGENT_ID = claudeDescriptor.id;
export const READ_ONLY_AGENT_ID = codexDescriptor.id;
