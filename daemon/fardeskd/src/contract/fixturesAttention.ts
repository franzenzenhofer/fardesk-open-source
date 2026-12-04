// Fixtures of dismissing one wait at the computer (feature "dismiss-attention", #260).
import type { FixtureCases } from "./fixtureTypes.js";

/** The attention id of the `waitingTerminal` session fixtures; written as a repeat so no long key-like string stands in the source. */
export const WAIT_ATTENTION_ID = "5b0e7d21".repeat(4);

export const dismissAttentionRequestFixtures: FixtureCases<"DismissAttentionRequest"> = { dismiss: { attentionId: WAIT_ATTENTION_ID } };
