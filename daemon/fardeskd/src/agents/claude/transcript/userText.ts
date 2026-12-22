// What a user line means for the phone: a prompt, an interruption, or nothing at all.
import type { ContentBlock, PeerOrigin, UserLine } from "./lineTypes.js";
import { shellCommand, shellOutput } from "./shellCommand.js";
import { commandOutput } from "./systemText.js";

// Claude Code's own wrapper around a message that arrives from another session (a reply sent by
// Fardesk into a terminal session). Real example: test/fixtures/transcripts/31-peer-message-wrapper.jsonl.
export const PEER_PREFIX = "Another Claude session sent a message:\n";
export const PEER_SUFFIX_START = "\n\nThis came from another Claude session";
/** What a message of the app carries as its sender when it reaches a chat through the session inbox. */
const OWN_SENDER = "fardesk";
export const SUBAGENT_REPORT_TEXT = "A subagent handed back its report";
/** The goal check starts a turn of its own with a prompt nobody typed. */
const AUTO_ORIGIN_KIND = "auto-continuation";
export const IMAGE_MARKER = "[image]";
export const INTERRUPTED_TEXT = "Interrupted";

const HARNESS_TAGS = [
  "system-reminder",
  "local-command-caveat",
  "local-command-stdout",
  "local-command-stderr",
  "command-message",
  "task-notification",
  "user-prompt-submit-hook",
  "bash-input",
  "bash-stdout",
  "bash-stderr",
];
const HARNESS_OPEN = `<(${HARNESS_TAGS.join("|")})(?:\\s[^>]*)?>`;
const HARNESS_BLOCK = new RegExp(`${HARNESS_OPEN}[\\s\\S]*?</\\1>`, "g");
// A block cut off before its closing tag (a truncated text) is dropped to the end only when it starts the text: a
// tag name the writer typed in the middle of a prompt (while talking about Claude Code) is his own words.
const UNCLOSED_HARNESS_START = new RegExp(`^${HARNESS_OPEN}[\\s\\S]*$`);
// Claude Code wraps a long message that was pasted (also one Fardesk types into a terminal chat) in
// <pasted_content id="x"> ... </pasted_content id="x">. The words inside ARE the message, with its "Attached" lines:
// only the two tags go. Left in, the phone showed the tags and found no picture (2026-11-26).
// Claude Code sets the wrapper apart with its own blank line on each side ("\n\n<pasted_content>\n...\n</pasted_content>
// \n\n"); those breaks are the wrapper's, not the writer's, and go with it. A long text that reached the terminal in two
// reads was cut into a paste chunk and typed keys INSIDE a word: kept, the breaks split "ac" / blank / "tually" (#266).
const PASTED_OPEN = /(?:\n\n)?<pasted_content(?:\s[^>]*)?>\n?/g;
const PASTED_CLOSE = /\n?<\/pasted_content(?:\s[^>]*)?>(?:\n\n)?/g;
/** The frame around the words of another session; without it (an older Claude Code, the app's own message) there is no such tag. */
const SESSION_MESSAGE = /<cross-session-message(?:\s[^>]*)?>\n?([\s\S]*?)\n?<\/cross-session-message>/;
const COMMAND_NAME = /<command-name>([^<]*)<\/command-name>/;
const COMMAND_ARGS = /<command-args>([^<]*)<\/command-args>/;
const INTERRUPT_MARKER = /^\[Request interrupted by user[^\]]*\]$/;

/** "assistant": words that are neither the user's nor Claude's (`origin`), on the side of the answers. */
export type UserRow = { kind: "user" | "system"; text: string } | { kind: "assistant"; text: string; origin: "session" | "command" };

function slashCommand(text: string): string | null {
  const name = COMMAND_NAME.exec(text)?.[1];
  if (name === undefined) return null;
  const args = COMMAND_ARGS.exec(text)?.[1] ?? "";
  return `${name.trim()} ${args.trim()}`.trim();
}

function visibleText(text: string): string {
  const unwrapped = text.replace(PASTED_OPEN, "").replace(PASTED_CLOSE, "").replace(HARNESS_BLOCK, "").trim();
  return slashCommand(text) ?? unwrapped.replace(UNCLOSED_HARNESS_START, "");
}

function unwrapPeer(text: string): string {
  const framed = SESSION_MESSAGE.exec(text)?.[1];
  if (framed !== undefined) return framed;
  const withoutPrefix = text.startsWith(PEER_PREFIX) ? text.slice(PEER_PREFIX.length) : text;
  const suffixAt = withoutPrefix.indexOf(PEER_SUFFIX_START);
  return suffixAt === -1 ? withoutPrefix : withoutPrefix.slice(0, suffixAt);
}

function partsOf(block: ContentBlock, isPeer: boolean): string[] {
  if (block.type === "image") return [IMAGE_MARKER];
  if (block.type !== "text") return [];
  const text = visibleText(isPeer ? unwrapPeer(block.text) : block.text);
  return text === "" ? [] : [text];
}

const rawText = (line: UserLine): string => line.blocks.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");

function otherSessionRow(line: UserLine, peer: PeerOrigin): UserRow | null {
  if (peer.isSubagent) return { kind: "system", text: SUBAGENT_REPORT_TEXT };
  const framed = SESSION_MESSAGE.exec(rawText(line))?.[1];
  if (peer.from === OWN_SENDER || framed === undefined) return null;
  const words = (peer.body ?? framed).trim();
  return { kind: "assistant", origin: "session", text: `**Message from ${peer.name === null ? "another session" : `"${peer.name}"`}**\n\n${words}` };
}

/** A line that is only a command the user ran in the terminal, or what it printed. */
function commandRow(text: string): UserRow | null {
  const command = shellCommand(text);
  if (command !== null) return { kind: "user", text: command };
  const output = shellOutput(text);
  if (output !== null) return { kind: "assistant", origin: "command", text: output };
  const printed = commandOutput(text);
  return printed === null ? null : { kind: "system", text: printed };
}

export function userRowOf(line: UserLine): UserRow | null {
  const isPeer = line.peer !== null;
  const other = line.peer === null ? null : otherSessionRow(line, line.peer);
  if (other !== null) return other;
  if ((line.isMeta && !isPeer) || line.isCompactSummary) return null;
  const text = line.blocks.flatMap((block) => partsOf(block, isPeer)).join("\n");
  if (text === "") {
    return commandRow(rawText(line));
  }
  if (line.originKind === AUTO_ORIGIN_KIND) return { kind: "system", text };
  return INTERRUPT_MARKER.test(text) ? { kind: "system", text: INTERRUPTED_TEXT } : { kind: "user", text };
}
