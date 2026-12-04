/** What became of a message sent to a chat: it started a turn, or it waits behind the turn that is running. */
export type MessageOutcome = "delivered" | "queued";
