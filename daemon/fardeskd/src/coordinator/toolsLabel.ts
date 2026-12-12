// The coordinator tools that tidy the phone list: the name, picture and pin of a chat, and removing a stopped chat.
// A name or picture the user chose is kept: these tools replace it only when the user asked for exactly that.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { emojiPairSchema, emojiSchema } from "../contract/emoji.js";
import { NAME_MAX_LENGTH } from "../contract/label.js";
import { FardeskError } from "../core/errors.js";
import type { LabelWriter } from "../contract/schema.js";
import { readImageFile } from "./imageFile.js";
import { answer, machine, sessionId } from "./toolKit.js";
import type { ToolFactory } from "./toolKit.js";

const replaceUserChoice = z
  .boolean()
  .default(false)
  .describe("true ONLY when the user asked you in their own message to replace the name or picture they chose themselves; else the call is refused for such a chat");

const writerOf = (replace: boolean): LabelWriter => (replace ? "auto-on-request" : "auto");

const setSessionImage: ToolFactory = (backend) =>
  tool(
    "set_session_image",
    "Set the picture of a chat: the phone list shows it in a circle instead of the generated one, so make it colourful (a strong background colour to every edge, subject in the middle), never grey. The subject is a small word game, never random: one big main thing and one small companion that rhyme or make a pun, if possible fitting what the chat is about (shark + bark, elephant + pants, dragon + wagon, cat + bed, monkey + wrench). A chat with a family (list_sessions) keeps the family motif and colour: the same big subject and background colour as the other pictures of its family, one detail varied. path is an absolute path of a JPEG or PNG file on THIS machine (an image you made or downloaded), at most 2 MB; scale a bigger one down first, e.g. `sips -Z 512 <file>` on macOS or ImageMagick `convert -resize 512x512 <file> <out>`. Works on a session of any machine.",
    { machine, sessionId, path: z.string().min(1).describe("Absolute path of the JPEG or PNG file"), replaceUserChoice },
    async (args) => answer(async () => `image set (${await backend.setSessionImage(args.machine, args.sessionId, { image: readImageFile(args.path), by: writerOf(args.replaceUserChoice) })})`),
  );

const setSessionEmoji: ToolFactory = (backend) =>
  tool(
    "set_session_emoji",
    "Give a chat its picture as an emoji word game, drawn by the app like the default pictures (soft colour circle, a big emoji and a small tilted companion). This is the DEFAULT way to give a chat a picture; set_session_image is only for a real photo or drawing. The pair replaces a photo the chat has. Pick main + companion so they rhyme or make a pun and, when possible, fit what the chat is about: shark + bark (dog), elephant + pants (jeans), dragon + wagon (railway car), cat + bed, monkey + wrench, bee + key, goat + boat, mouse + house, crab + cab, ghost + toast. One emoji each. Never a random pair. A chat with a family (list_sessions): keep the main emoji the other chats of its family have (their emoji in list_sessions) and vary only the companion.",
    { machine, sessionId, main: emojiSchema.describe("The big emoji, e.g. 🦈"), companion: emojiSchema.describe("The small emoji that rhymes or puns with it, e.g. 🐕"), replaceUserChoice },
    async (args) =>
      answer(async () => {
        // Checked here too: a local chat's label is written without the HTTP route's check.
        const pair = emojiPairSchema.safeParse({ main: args.main, companion: args.companion });
        if (!pair.success) throw new FardeskError("invalid_request", "main and companion must be one emoji each");
        const emoji = pair.data;
        await backend.labelSession(args.machine, args.sessionId, { emoji, by: writerOf(args.replaceUserChoice) });
        return `emoji picture set: ${args.main} + ${args.companion}`;
      }),
  );

const clearSessionImage: ToolFactory = (backend) =>
  tool(
    "clear_session_image",
    "Remove the picture of a chat: the phone list shows the generated picture again.",
    { machine, sessionId, replaceUserChoice },
    async (args) =>
      answer(async () => {
        await backend.clearSessionImage(args.machine, args.sessionId, writerOf(args.replaceUserChoice));
        return "image cleared";
      }),
  );

const renameSession: ToolFactory = (backend) =>
  tool(
    "rename_session",
    "Give a chat a short name of its own in the phone list, so chats can be told apart. Always the form \"project: current task\" (at most 40 characters): the short project or folder name, then the chat's current main task in 1 to 4 words, e.g. \"fardesk: question card\". Chats with the same family (list_sessions) share the project part their names already use (\"fardesk: mobile\", \"fardesk: flow test\"). An empty name removes it again.",
    { machine, sessionId, name: z.string().max(NAME_MAX_LENGTH), replaceUserChoice },
    async (args) =>
      answer(async () => {
        await backend.labelSession(args.machine, args.sessionId, { name: args.name, by: writerOf(args.replaceUserChoice) });
        return args.name.trim() === "" ? "name removed" : `renamed to "${args.name.trim()}"`;
      }),
  );

const pinSession: ToolFactory = (backend) =>
  tool(
    "pin_session",
    "Pin a chat (it stays in the phone list, first in its machine, also when it is stopped or old) or unpin it. Only when the user asks.",
    { machine, sessionId, pinned: z.boolean() },
    async (args) =>
      answer(async () => {
        await backend.labelSession(args.machine, args.sessionId, { pinned: args.pinned });
        return args.pinned ? "pinned" : "unpinned";
      }),
  );

const hideSession: ToolFactory = (backend) =>
  tool(
    "hide_session",
    "Move a STOPPED chat out of the main list and under Older chats (refused for a running one). Allowed for any stopped chat at any time, also one that stopped minutes ago, and on your own initiative when you tidy the list (the user gave you that right, 2026-11-24). It stays on disk, Older chats and search_sessions still show it, and it returns to the main list when it runs again.",
    { machine, sessionId },
    async (args) =>
      answer(async () => {
        await backend.hideSession(args.machine, args.sessionId);
        return "moved under Older chats";
      }),
  );

export const labelTools: ToolFactory[] = [setSessionImage, setSessionEmoji, clearSessionImage, renameSession, pinSession, hideSession];
