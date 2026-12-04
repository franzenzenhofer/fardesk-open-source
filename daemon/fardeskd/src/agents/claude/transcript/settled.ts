// Where a transcript can be cut so that the part before the cut never changes again: at a line that starts a turn
// (a prompt the user typed), when everything before it is settled.
import { collect } from "./collect.js";
import { isConversationLine } from "./lineTypes.js";
import type { TranscriptLine } from "./lineTypes.js";
import { userRowOf } from "./userText.js";

/** True for a prompt of the user on the main chain that shows as its own row: such a row ends every merged run before it. */
export function startsTurn(line: TranscriptLine): boolean {
  if (!isConversationLine(line) || line.isSidechain || line.type !== "user" || line.queuedPrompt) return false;
  return userRowOf(line)?.kind === "user";
}

/** True when later lines cannot change the rows of these lines: every tool call has its result and no queued prompt is open. */
export function isSettled(lines: readonly TranscriptLine[]): boolean {
  return collect(lines).settled;
}
