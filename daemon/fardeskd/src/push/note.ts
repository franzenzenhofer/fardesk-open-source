// A short note an agent sends to the phone of the person it works for (`fardeskd notify`): the request, the answer, and
// how often it may. Not part of the app contract: only the command line of this package calls the route.
import { z } from "zod";
import { NAME_MAX_LENGTH } from "../contract/label.js";
import { FardeskError } from "../core/errors.js";
import { MS_PER_HOUR, MS_PER_MINUTE, MS_PER_SECOND } from "../core/time.js";

export const NOTE_TEXT_MAX = 240;
/** One note a minute for one chat, and this many an hour for the whole computer: a phone that buzzes all the time gets muted. */
export const NOTES_PER_HOUR = 12;

export const noteRequestSchema = z.object({
  sessionId: z.string().min(1),
  title: z.string().trim().min(1).max(NAME_MAX_LENGTH),
  body: z.string().trim().min(1).max(NOTE_TEXT_MAX),
});
/** `devices`: the phones that took it. `textShown`: false when the push privacy setting of this computer hides the words. */
export const noteAnswerSchema = z.object({ devices: z.number().int().nonnegative(), textShown: z.boolean() });
export type NoteAnswer = z.infer<typeof noteAnswerSchema>;

export type NoteLimiter = {
  /**
   * Counts one note, or throws `rate_limited` with the seconds to wait when this chat or this computer sent too many. It
   * counts before the note goes out, and also one that no phone took: else many at once all pass.
   */
  take(sessionId: string): void;
};

export function createNoteLimiter(now: () => number): NoteLimiter {
  let notes: { sessionId: string; at: number }[] = [];
  const refuse = (what: string, freeAt: number): never => {
    throw new FardeskError("rate_limited", `${what}: the next note can go out in ${Math.ceil((freeAt - now()) / MS_PER_SECOND)} s`);
  };
  return {
    take(sessionId): void {
      notes = notes.filter((note) => now() - note.at < MS_PER_HOUR);
      const last = notes.findLast((note) => note.sessionId === sessionId);
      if (last !== undefined && now() - last.at < MS_PER_MINUTE) refuse("this chat sent a note less than a minute ago", last.at + MS_PER_MINUTE);
      const oldest = notes[0];
      if (oldest !== undefined && notes.length >= NOTES_PER_HOUR) refuse(`this computer sent ${notes.length} notes in the last hour`, oldest.at + MS_PER_HOUR);
      notes.push({ sessionId, at: now() });
    },
  };
}
