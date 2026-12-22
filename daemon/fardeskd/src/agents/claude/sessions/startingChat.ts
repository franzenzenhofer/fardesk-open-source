// A Claude Code that asks something before its chat exists: whether to trust the folder, or to accept Bypass Permissions
// mode. It has written no state file and no transcript yet (2.1.355, read on live sessions), so the store cannot find it
// on its own; service/startingChats.ts does. The store lists it as a chat that waits at the computer, and the phone shows
// and answers its dialog like any other (feature "screen-dialogs"). Once Claude Code registers the chat, the real one
// takes its place under its own id.
import { createHash } from "node:crypto";
import type { HomedProcess } from "./storeSources.js";

/** `asks`: the question in a few words (startQuestionOf). `startedAt`: the start of the process (epoch ms). */
export type StartingChat = { pid: number; cwd: string; startedAt: number; asks: string };

const UUID_PARTS = /^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/;

/** The same id for the same process, also after the daemon restarted; in the form of every chat id. */
export function startingChatId({ pid, startedAt }: Pick<StartingChat, "pid" | "startedAt">): string {
  return createHash("sha256").update(`starting chat ${String(pid)} ${String(startedAt)}`).digest("hex").replace(UUID_PARTS, "$1-$2-$3-$4-$5");
}

/** The entry of the store: a terminal chat that waits. Its home is not known before it registers. */
export function startingProcess({ pid, cwd, startedAt, asks }: StartingChat): HomedProcess {
  return {
    home: null,
    process: {
      pid, cwd, startedAt, updatedAt: startedAt, sessionId: startingChatId({ pid, startedAt }), status: "waiting", waitingFor: asks,
      name: null, kind: "interactive", entrypoint: "cli", tmux: null, messagingSocketPath: null, starting: true,
    },
  };
}
