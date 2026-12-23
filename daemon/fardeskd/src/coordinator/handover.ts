// What a new piece of the Coordinator's chat knows before its first message: the one handover text for every case (size,
// pause, Compact, Clear, a restart, another computer). It goes in with the first message, unseen by the owner.
import type { Activity } from "../contract/schema.js";
import type { Note } from "./memory.js";
import { sinceFreshStart } from "./note.js";
import { spokenRows } from "./spoken.js";

/**
 * The most one hook callback may add: Claude Code replaces a longer text by its first 2 KB and a file name (measured
 * 2026-12-23 with 2.1.355: 9,013 characters arrive whole, 14,000 do not). Each callback has this limit of its own.
 */
export const HOOK_CONTEXT_CHARS = 9_800;
const MAX_MESSAGE_CHARS = 900;

const INTRO =
  "This is one long chat with the owner that Fardesk carries on in pieces, so it stays fast. You take over now. The owner sees no break: do not mention it, do not greet, just go on. Older messages are not lost: search_history finds them.";
const CUT_OFF = "The work on the owner's last message was cut off in the middle. Before you do any of it again, check what is already done.";
const MEMORY = "Your memory (Fardesk writes it for you from what was said):";
const RECENT = "The last messages, oldest first:";
const PARAGRAPH = "\n\n";

/**
 * The owner's last message has no answer after its last step: the turn ended in the middle (a crash, a restart, a
 * computer that went away). A turn the owner interrupted ends with a line that says so, and is not one of them.
 */
export function wasCutOff(rows: readonly Activity[]): boolean {
  const last = rows.at(-1);
  return last !== undefined && rows.some((row) => row.kind === "user") && last.kind !== "assistant" && last.kind !== "system";
}

/** `rows`: the whole diary, oldest first. The last messages get all the room the rest leaves; "" when there is no past. */
export function handoverText(notes: readonly Note[], rows: readonly Activity[]): string {
  if (notes.length === 0 && rows.length === 0) return "";
  const known = sinceFreshStart(rows);
  const memory = notes.length === 0 ? [] : [`${MEMORY}\n${notes.map(({ text }) => `- ${text}`).join("\n")}`];
  const cutOff = wasCutOff(known) ? [CUT_OFF] : [];
  const used = [INTRO, ...memory, RECENT, ...cutOff].join(PARAGRAPH).length + PARAGRAPH.length;
  const recent = spokenRows(known, { maxChars: MAX_MESSAGE_CHARS, totalChars: HOOK_CONTEXT_CHARS - used });
  return [INTRO, ...memory, ...(recent.length === 0 ? [] : [`${RECENT}\n${recent.join("\n")}`]), ...cutOff].join(PARAGRAPH);
}
