// What a system line of Claude Code means for the phone: one small note in the chat, or nothing.
import { stripVTControlCharacters } from "node:util";
import { firstLine, truncate } from "../../../feed/text.js";
import { COMPACT_SUBTYPE } from "./lineTypes.js";
import type { SystemLine } from "./lineTypes.js";

export const ERROR_TEXT_MAX = 200;
export const NOTE_TEXT_MAX = 600;
export const COMPACTED_TEXT = "Conversation compacted";
export const API_ERROR_SUBTYPE = "api_error";
export const API_ERROR_FALLBACK = "API error";
export const RECAP_PREFIX = "Recap: ";
/** The levels of an `informational` line that tell the user something went wrong; notices and plugin state stay out of the chat. */
const LOUD_LEVELS: readonly (string | null)[] = ["warning", "error"];

const COMMAND_OUTPUT = /<local-command-(?:stdout|stderr)>([\s\S]*?)<\/local-command-(?:stdout|stderr)>/g;
/** `/compact` prints this next to its compact boundary, which is the note already shown. */
const COMPACTED_OUTPUT = /^Compacted\b/;

const orNull = (text: string): string | null => (text === "" ? null : truncate(text, NOTE_TEXT_MAX));

/** What a slash command printed (`/usage`, `/login`, `/plan`), without colours; null when it printed nothing worth a note. */
export function commandOutput(text: string): string | null {
  const printed = [...text.matchAll(COMMAND_OUTPUT)].map((match) => stripVTControlCharacters(match[1] ?? "").trim());
  const joined = printed.filter((part) => part !== "").join("\n");
  return COMPACTED_OUTPUT.test(joined) ? null : orNull(joined);
}

type Reader = (line: SystemLine, content: string) => string | null;

const READERS: Record<string, Reader> = {
  [COMPACT_SUBTYPE]: () => COMPACTED_TEXT,
  [API_ERROR_SUBTYPE]: (line) => truncate(firstLine(line.errorMessage ?? API_ERROR_FALLBACK), ERROR_TEXT_MAX),
  away_summary: (_line, content) => (content === "" ? null : orNull(`${RECAP_PREFIX}${content}`)),
  scheduled_task_fire: (_line, content) => orNull(content),
  informational: (line, content) => (LOUD_LEVELS.includes(line.level) ? orNull(content) : null),
  local_command: (_line, content) => commandOutput(content),
  goal_status: (_line, content) => orNull(content),
  hook_system_message: (_line, content) => orNull(content),
};

export function systemText(line: SystemLine): string | null {
  const read = Object.hasOwn(READERS, line.subtype) ? READERS[line.subtype] : undefined;
  return read === undefined ? null : read(line, (line.content ?? "").trim());
}

/** A goal (`/goal`) as Claude Code reports it: when it is set, and after each check. */
export type GoalStatus = { met: boolean; sentinel: boolean; condition: string; reason: string };

export function goalText({ met, sentinel, condition, reason }: GoalStatus): string {
  if (sentinel) return `Goal set: ${condition}`;
  const verdict = met ? "Goal met" : "Goal not met yet";
  return `${verdict}: ${reason === "" ? condition : reason}`;
}
