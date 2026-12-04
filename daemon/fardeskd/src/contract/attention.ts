// Dismissing one wait at the computer from the phone (feature "dismiss-attention", #260). Re-exported by contract/schema.ts.
// A chat that waits at a dialog only the computer can answer (`waitingFor: "terminal"`) needs the owner for as long as
// the dialog stays open. The owner can say "I know, leave it" for exactly that one wait: the chat then leaves every
// count of chats that need him, on every device, until it waits anew. Nothing is typed into the dialog, nothing is muted.
//
// `SessionSummary.attentionId`: the id of the current wait at the computer, present only while there is one. It stays
// the same for the whole wait (also over a daemon restart) and is new for every new wait.
// `SessionSummary.attentionDismissed`: true once that wait was dismissed; absent otherwise.
// `POST /v1/sessions/:id/attention/dismiss` with DismissAttentionRequest -> OkResult; 409 when `attentionId` is not the
// chat's current wait (it ended, or it waits anew), 404 for an unknown chat.
import { z } from "zod";

export const attentionIdSchema = z.string().min(1).max(128);

export const dismissAttentionRequestSchema = z.object({ attentionId: attentionIdSchema });

export type DismissAttentionRequest = z.infer<typeof dismissAttentionRequestSchema>;
