// The messages that wait for the owner's answer to a cold question (#237), kept on disk so a daemon restart loses none:
// one entry per chat with the facts the question showed, the messages in order (the one being sent marked so), whether it
// was asked, and what failed last.
import { join } from "node:path";
import { z } from "zod";
import { readJsonState, writeJsonState } from "../core/jsonState.js";

export const COLD_STATE_FILE = "cold-messages.json";

const messageSchema = z.strictObject({
  text: z.string(),
  attachmentIds: z.array(z.string().min(1)),
  /** The app's id for the message: a resend with the same id is not added twice. */
  clientMessageId: z.string().min(1).optional(),
  /**
   * The paired device that sent it (L-6): its id, or `master` for the machine itself (also the Coordinator and the CLI).
   * When that device is revoked or signs out, the message is dropped. A file written before the field has none: the
   * machine itself.
   */
  sender: z.string().min(1).optional(),
  /**
   * Written right before each send (#239): the chat it goes to and since when (ms epoch). A terminal chat takes the text
   * and the transcript confirms it a few seconds later; after a restart in between, the chat's transcript is checked
   * for it before it is sent again. `seen`: the ids of that chat's rows that showed the same words already before the
   * send began; they never count as this message (CXG-7). A file written before the field has none: every row counts.
   */
  sending: z.strictObject({ sessionId: z.string().min(1), since: z.number(), seen: z.array(z.string()).optional() }).optional(),
});

const chatSchema = z.strictObject({
  sessionId: z.string().min(1),
  cold: z.strictObject({ inactiveSince: z.number(), contextTokens: z.number().int().nonnegative() }),
  messages: z.array(messageSchema),
  /** True once the question was raised (on the phone); a loaded entry is asked again either way. */
  asked: z.boolean(),
  /** One plain line when carrying out the last answer failed or the chat stopped meanwhile; shown with the question. */
  problem: z.string().min(1).nullable(),
});

const stateSchema = z.strictObject({ chats: z.array(chatSchema) });

export type HeldMessage = z.infer<typeof messageSchema>;
export type WaitingChat = z.infer<typeof chatSchema>;

export type ColdState = { read(): WaitingChat[]; write(chats: readonly WaitingChat[]): void };

/** The file in the daemon's state folder: read with the strict schema, written private (600) and atomic (core/jsonState.ts). */
export function coldStateFile(stateDir: string): ColdState {
  const path = join(stateDir, COLD_STATE_FILE);
  return {
    read: (): WaitingChat[] => readJsonState(path, stateSchema, "cold-message state file", { chats: [] }).chats,
    write(chats): void {
      writeJsonState(path, { chats });
    },
  };
}
