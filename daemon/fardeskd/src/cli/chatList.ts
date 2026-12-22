// The chats `fardeskd chats` and `fardeskd notify` work with: this computer's from its own daemon, on a hub also every
// member's through the hub. Read tolerantly: a member may run an older or newer Fardesk.
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { AGENT_ADAPTERS } from "../agents/registry.js";
import type { Config } from "../config/config.js";
import { expandHome } from "../config/config.js";
import { errorMessage } from "../core/errors.js";
import { isInside, isInsideOrEqual } from "../core/paths.js";
import { callDaemon } from "./daemonClient.js";
import type { CommandContext } from "./types.js";

const chatSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  cwd: z.string(),
  status: z.string(),
  waitingFor: z.string().nullable().default(null),
  owned: z.boolean().default(false),
  agent: z.string(),
  background: z.number().default(0),
  label: z.object({ name: z.string().nullable() }).optional(),
  updatedAt: z.string(),
});
const chatsSchema = z.array(chatSchema);
const membersSchema = z.object({ machines: z.array(z.object({ name: z.string(), hub: z.boolean(), online: z.boolean(), problem: z.string().nullable() })) });

export type ChatRow = {
  computer: string;
  id: string;
  title: string;
  agent: string;
  folder: string;
  /** working, waiting, idle or ended. */
  status: string;
  /** What it waits for (a permission, a question, a dialog at the computer); null while it waits for nothing. */
  waitingFor: string | null;
  /** Background jobs that still run after its turn. */
  backgroundJobs: number;
  /** Fardesk runs this chat itself: it ends when the daemon restarts. */
  startedByFardesk: boolean;
  /** The chat this command runs in, or the one whose agent started it (see `ownChatWords`). */
  thisChat: boolean;
  updatedAt: string;
};
export type ChatList = { chats: ChatRow[]; /** Computers whose chats could not be read, and why. */ missing: { computer: string; reason: string }[] };

/** The ids the agents name in the environment of a command they run. Several when one agent runs another one. */
export const chatIdsOf = (env: NodeJS.ProcessEnv): string[] => AGENT_ADAPTERS.flatMap((adapter) => env[adapter.sessionVariable] ?? []);

/** An agent that runs inside another one inherits its id, and nothing says which of the two is the inner one: then the words say both. */
export const ownChatWords = (env: NodeJS.ProcessEnv): string => (chatIdsOf(env).length > 1 ? "this chat or the one that started it" : "this chat");

function rowsOf(computer: string, chats: z.infer<typeof chatsSchema>, own: readonly string[]): ChatRow[] {
  return chats.map((chat) => ({
    computer, id: chat.id, title: chat.label?.name ?? chat.title, agent: chat.agent, folder: chat.cwd, status: chat.status, waitingFor: chat.waitingFor,
    backgroundJobs: chat.background, startedByFardesk: chat.owned, thisChat: own.includes(chat.id), updatedAt: chat.updatedAt,
  }));
}

/** "visible": the list the phone shows. "all": also what it leaves out, chats that are quiet for days, test and automation runs. */
export type ChatScope = "visible" | "all";

/** The chats of this computer alone. A daemon that does not answer is one missing computer. */
export async function ownChats(context: CommandContext, config: Config, scope: ChatScope = "visible"): Promise<ChatList> {
  const answer = await callDaemon(context, { method: "GET", path: `/v1/sessions?scope=${scope}` }, chatsSchema);
  if (answer.kind === "offline") return { chats: [], missing: [{ computer: config.name, reason: answer.reason }] };
  return { chats: rowsOf(config.name, answer.value, chatIdsOf(context.io.env)), missing: [] };
}

async function memberChats(context: CommandContext, name: string): Promise<ChatList> {
  try {
    const answer = await callDaemon(context, { method: "GET", path: `/m/${encodeURIComponent(name)}/v1/sessions` }, chatsSchema);
    return answer.kind === "offline" ? { chats: [], missing: [{ computer: name, reason: answer.reason }] } : { chats: rowsOf(name, answer.value, []), missing: [] };
  } catch (error) {
    return { chats: [], missing: [{ computer: name, reason: errorMessage(error) }] };
  }
}

const merged = (lists: readonly ChatList[]): ChatList => ({ chats: lists.flatMap((list) => list.chats), missing: lists.flatMap((list) => list.missing) });

/** On a hub the chats of every computer, else only this one's. */
export async function networkChats(context: CommandContext, config: Config): Promise<ChatList> {
  const own = await ownChats(context, config);
  if (!config.hub.enabled || own.missing.length > 0) return own;
  const hub = await callDaemon(context, { method: "GET", path: "/v1/hub" }, membersSchema);
  const members = hub.kind === "offline" ? [] : hub.value.machines.filter((machine) => !machine.hub);
  return merged([own, ...(await Promise.all(members.map(async (member) =>
    member.online ? memberChats(context, member.name) : { chats: [], missing: [{ computer: member.name, reason: member.problem ?? "offline" }] })))]);
}

function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * The chats that work in `folder`: there, in a folder inside it, or in one around it (a chat in the repository also edits
 * its subfolders). A chat in the home folder or above it is around everything and says nothing, so it is left out.
 */
export function inFolder(chats: readonly ChatRow[], folder: string, home: string): ChatRow[] {
  const wanted = realPath(resolve(expandHome(folder)));
  const realHome = realPath(home);
  return chats.filter((chat) => {
    const place = realPath(chat.folder);
    return isInsideOrEqual(place, wanted) || (isInside(wanted, place) && !isInsideOrEqual(realHome, place));
  });
}
