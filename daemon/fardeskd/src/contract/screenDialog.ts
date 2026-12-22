// A dialog of the agent that no request describes, read from the chat's terminal (feature "screen-dialogs", #255).
// Claude Code shows some dialogs without a hook (a notice at start, a picker the user opened, an offer about a mode):
// the chat then waits ("dialog open") and the phone had nothing to show. Re-exported by contract/schema.ts.
//
// `GET /v1/sessions/:id/screen-dialog` -> ScreenDialogResult: only while the session waits at the computer
// (`waitingFor: "terminal"`) and no request of it is open; otherwise `shown: false` with `reason` in plain words.
// `POST /v1/sessions/:id/screen-dialog` with ScreenDialogAnswerRequest -> OkResult: chooses `digit` only when a fresh read
// of the screen shows a dialog whose whole text has exactly the `id` the phone was shown; 409 otherwise.
import { z } from "zod";
import { isoTimestamp } from "./states.js";

/** One option of the dialog: its number (the key that chooses it, or its place from the top) and its words as the terminal shows them. */
export const screenChoiceSchema = z.object({ digit: z.string().regex(/^[1-9]$/), label: z.string().min(1) });

/**
 * The dialog's own words (`text`, from below its top rule to its footer, as plain lines) and its `choices`: numbered as
 * on the screen, or counted from the top when its options carry no numbers ("Yes, I trust this folder"; the daemon then
 * moves the pointer there and confirms). No choices when it has none, or `cut` (too long to show whole, never answered
 * from the phone). `id`: SHA-256 (hex) of `text`, sent back with an answer. `readAt`: when the screen was read.
 */
export const screenDialogSchema = z.object({
  id: z.string().regex(/^[0-9a-f]{64}$/),
  text: z.string(),
  choices: z.array(screenChoiceSchema),
  cut: z.boolean(),
  readAt: isoTimestamp,
});

/** `shown`: a dialog was read (`dialog`); false: there is none to show, `reason` says why. */
export const screenDialogResultSchema = z.object({ shown: z.boolean(), dialog: screenDialogSchema.optional(), reason: z.string().min(1).optional() });

export const screenDialogAnswerRequestSchema = z.object({ id: z.string().regex(/^[0-9a-f]{64}$/), digit: z.string().regex(/^[1-9]$/) });

export type ScreenDialogResult = z.infer<typeof screenDialogResultSchema>;
export type ScreenDialogAnswerRequest = z.infer<typeof screenDialogAnswerRequestSchema>;
