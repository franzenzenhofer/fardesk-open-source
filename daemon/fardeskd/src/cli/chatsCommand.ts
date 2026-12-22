// `fardeskd chats [--folder <path>] [--all] [--json]`: what runs where, so an agent sees who else works in its folder.
import { homedir } from "node:os";
import { loadConfig } from "../config/config.js";
import type { Config } from "../config/config.js";
import { inFolder, networkChats, ownChats, ownChatWords } from "./chatList.js";
import type { ChatList, ChatRow } from "./chatList.js";
import { columns, count, jsonText, oneLine } from "./columns.js";
import { restartCommand } from "./restartCommand.js";
import { EXIT_FAILURE, EXIT_OK } from "./types.js";
import type { CommandContext } from "./types.js";

const MAX_TITLE = 60;
const MAX_REASON = 300;
const ENDED = "ended";
/** What needs the person first, then what runs, then what rests. */
const ORDER: readonly string[] = ["waiting", "working", "idle", ENDED];

const rank = (chat: ChatRow): number => (chat.thisChat ? -1 : ORDER.indexOf(chat.status));
const sorted = (chats: readonly ChatRow[]): ChatRow[] => chats.toSorted((a, b) => rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt));

function stateOf(chat: ChatRow, own: string): string {
  const waits = chat.status === "waiting" && chat.waitingFor !== null ? `waiting (${chat.waitingFor})` : chat.status;
  const jobs = chat.backgroundJobs > 0 ? `, ${count(chat.backgroundJobs, "background job")}` : "";
  return `${waits}${jobs}${chat.startedByFardesk ? ", started by Fardesk" : ""}${chat.thisChat ? `, ${own}` : ""}`;
}

const isLive = (chat: ChatRow): boolean => chat.status !== ENDED;

/** What a restart of this computer's daemon would end: the question to answer before anyone restarts it. `live`: every live chat here, also those the list leaves out. */
function restartLines(context: CommandContext, live: readonly ChatRow[], computer: string): string[] {
  const how = `To restart it: ${restartCommand(context)}`;
  const ending = live.filter((chat) => chat.startedByFardesk);
  if (ending.length === 0) return [`A restart of the daemon on ${computer} ends no chat.`, how];
  const own = `${ownChatWords(context.io.env)} is ${ending.some((chat) => chat.thisChat) ? "" : "not "}one of them`;
  return [`A restart of the daemon on ${computer} ends ${count(ending.length, "chat")} (started by Fardesk); ${own}.`, `${how} (the person decides)`];
}

function lines({ chats, missing }: ChatList, withComputer: boolean, own: string): string[] {
  const rows = chats.map((chat) => [stateOf(chat, own), oneLine(chat.title, MAX_TITLE), ...(withComputer ? [chat.computer] : []), chat.agent, oneLine(chat.folder, Number.MAX_SAFE_INTEGER), chat.id]);
  return [
    ...(rows.length === 0 ? ["no chat found"] : columns(rows)),
    ...missing.map(({ computer, reason }) => oneLine(`${computer}: its chats could not be read: ${reason}`, MAX_REASON)),
  ];
}

/** The end of the list: the live chats of this computer that are not in it, and what a restart would do. */
async function closingLines(context: CommandContext, config: Config, listed: readonly ChatRow[]): Promise<string[]> {
  const live = (await ownChats(context, config, "all")).chats.filter(isLive);
  const left = live.filter(({ id }) => !listed.some((chat) => chat.id === id)).length;
  const hidden = left === 0 ? [] : [`Not listed: ${count(left, "open chat")} on ${config.name} (quiet for days, or a test or automation run); --folder <path> lists them too.`];
  return ["", ...hidden, ...restartLines(context, live, config.name)];
}

/** `--folder` asks who else works there on this computer's disk: only this computer's chats, but every one of them. Exit 1 when its daemon does not answer. */
export async function runChats(context: CommandContext): Promise<number> {
  const config = loadConfig(context.configPath);
  const { folder } = context;
  const list = folder === null ? await networkChats(context, config) : await ownChats(context, config, "all");
  const shown = list.chats.filter((chat) => context.all || isLive(chat));
  const chats = sorted(folder === null ? shown : inFolder(shown, folder, context.io.env["HOME"] ?? homedir()));
  const result: ChatList = { chats, missing: list.missing };
  if (context.json) context.io.stdout(jsonText({ thisComputer: config.name, everyComputer: folder === null && config.hub.enabled, ...result }));
  else for (const line of lines(result, folder === null && config.hub.enabled, ownChatWords(context.io.env))) context.io.stdout(line);
  if (list.missing.some(({ computer }) => computer === config.name)) return EXIT_FAILURE;
  if (!context.json && folder === null) for (const line of await closingLines(context, config, list.chats)) context.io.stdout(line);
  return EXIT_OK;
}
