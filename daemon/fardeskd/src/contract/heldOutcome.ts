// What became of a message the app sent that a question holds back (feature "message-outcome", #239). It rides on the
// row of the daemon's own cold question (`messages` of the dialog activity), keyed by the `clientMessageId` the app sent.
import { z } from "zod";

/**
 * "held": it waits on the computer for the answer to the question (answered another way than "discard", it goes out).
 * "not_sent": the answer was not to send it; `reason` says why in plain words.
 * "sent" (#246): it went out to the chat `sessionId`: the same chat after "resume" and "compact", the new conversation
 * after "new_conversation". An app before it reads an unknown state and keeps the message as it was.
 */
export const heldOutcomeStateSchema = z.enum(["held", "not_sent", "sent"]);
export const heldOutcomeSchema = z.object({
  clientMessageId: z.string().min(1),
  state: heldOutcomeStateSchema,
  reason: z.string().min(1).optional(),
  /** Only with "sent": the chat the message went to. */
  sessionId: z.string().min(1).optional(),
  /**
   * The words of the message (L-6), cut to 500 characters: the card shows what an answer sends ("a question gate shows
   * what the terminal shows"). A message sent without a client message id (CLI, Coordinator, an older app) is listed
   * under an id the daemon made, so its words show too. Older daemons send no text; older apps ignore it.
   */
  text: z.string().optional(),
});

export type HeldOutcome = z.infer<typeof heldOutcomeSchema>;
