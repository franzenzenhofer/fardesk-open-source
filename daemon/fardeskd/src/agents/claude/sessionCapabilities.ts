import type { SessionSummary } from "../../contract/schema.js";
import type { Capability } from "../types.js";
import { claudeDescriptor } from "./descriptor.js";

type Facts = Pick<SessionSummary, "status" | "replyMode" | "canStop">;

/** `start` belongs to the agent, not to a session. */
const AGENT_LEVEL: readonly Capability[] = ["start"];

/** A chat that asks something before it exists (sessions/startingChat.ts): it is read, and its question is answered. */
export const STARTING_CAPABILITIES: readonly Capability[] = ["list", "read", "live"];

/**
 * What can be done with this Claude chat right now: the agent's capabilities minus what the chat's state rules out.
 * The same rules the app applied before it read capabilities (`LegacyCapabilities` in FardeskStore): the reply field
 * follows `replyMode`, Stop follows `canStop`, a stopped chat has nothing to end, clear, compact or change the model of.
 */
export function claudeSessionCapabilities({ status, replyMode, canStop }: Facts): Capability[] {
  const ended = status === "ended";
  const ruledOut: Record<string, boolean> = {
    message: replyMode !== "composer",
    attach: replyMode !== "composer",
    takeover: replyMode !== "takeover",
    resume: replyMode !== "resume",
    interrupt: !canStop,
    end: ended,
    clear: ended,
    compact: ended,
    model: ended,
  };
  return claudeDescriptor.capabilities.filter((capability) => !AGENT_LEVEL.includes(capability) && ruledOut[capability] !== true);
}
