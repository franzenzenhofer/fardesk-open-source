// The overlays the core owns, put on what an agent source knows about a session: the agent id, the user's label, the
// mute flag, the automatic colour, the family and the dismissal of a wait. Set here once; no source builds them.
import type { SessionFacts } from "../agents/types.js";
import type { SessionLabel, SessionSummary } from "../contract/schema.js";

/**
 * `family`: null when the chat belongs to no family; the field is then left out. `dismissed`: the owner dismissed the
 * chat's current wait at the computer (`facts.attentionId`, #260); only then is `attentionDismissed` set.
 */
export type Overlay = { label: SessionLabel; muted: boolean; autoColor: SessionSummary["autoColor"]; family?: string | null; dismissed?: boolean };

export function decorate(facts: SessionFacts, agent: string, overlay: Overlay): SessionSummary {
  const { family, dismissed, ...rest } = overlay;
  const familyPart = family === null || family === undefined ? {} : { family };
  const dismissedPart = dismissed === true && facts.attentionId !== undefined ? { attentionDismissed: true as const } : {};
  return { ...facts, agent, capabilities: [...facts.capabilities], ...rest, ...familyPart, ...dismissedPart };
}
