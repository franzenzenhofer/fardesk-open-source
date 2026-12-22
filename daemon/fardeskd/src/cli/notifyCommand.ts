// `fardeskd notify <title> <text> [--chat <id>]`: a short note to the paired phones; a tap on it opens the chat.
import { loadConfig } from "../config/config.js";
import { FardeskError } from "../core/errors.js";
import { MASTER_ROUTE } from "../auth/masterRoutes.js";
import { noteAnswerSchema } from "../push/note.js";
import { chatIdsOf, ownChats } from "./chatList.js";
import { count } from "./columns.js";
import { callDaemon } from "./daemonClient.js";
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE } from "./types.js";
import type { CommandContext } from "./types.js";

const HIDDEN_TEXT = "the phone shows only that this chat is done: push privacy on this computer hides the words, so write them in the chat too";

/** `--chat`, else the chat this command runs in: of the ids the agents name, the one Fardesk lists. */
async function chatOf(context: CommandContext): Promise<string> {
  if (context.chat !== null) return context.chat;
  const named = chatIdsOf(context.io.env);
  if (named.length === 0) throw new FardeskError("invalid_request", "this command does not run inside a chat: name one with --chat <id> (fardeskd chats lists them)");
  const listed = (await ownChats(context, loadConfig(context.configPath))).chats;
  return named.find((id) => listed.some((chat) => chat.id === id)) ?? (named[0] as string);
}

export async function runNotify(context: CommandContext): Promise<number> {
  const { io } = context;
  const [title, body, ...rest] = context.args;
  if (title === undefined || body === undefined || rest.length > 0) {
    io.stderr("usage: fardeskd notify <title> <text> [--chat <id>] (put quotes around the title and around the text)");
    return EXIT_USAGE;
  }
  const answer = await callDaemon(context, { method: "POST", path: MASTER_ROUTE.notify, body: { sessionId: await chatOf(context), title, body } }, noteAnswerSchema);
  if (answer.kind === "offline") throw new FardeskError("machine_offline", answer.reason);
  const { devices, textShown } = answer.value;
  if (devices === 0) {
    io.stderr("no phone took the note: the push service refused it for every paired phone (see push_failed in the daemon log)");
    return EXIT_FAILURE;
  }
  io.stdout(`sent to ${count(devices, "phone")}`);
  if (!textShown) io.stdout(HIDDEN_TEXT);
  return EXIT_OK;
}
