// Opens a chat in a visible terminal on this Mac (owner, 2026-11-24): a new tab in the running Ghostty, in the chat's
// folder, that runs `claude` itself, so the chat is on the screen and still reaches the phone through the hooks.
// The tab is opened through Ghostty's own AppleScript (foreign/ghosttyScripts.ts OPEN_SCRIPT), never with
// `open -na`, which starts a second Ghostty that AppleScript then cannot tell apart from the first.
import { existsSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import type { PermissionMode } from "../../../contract/schema.js";
import { programs } from "../../program.js";
import type { ProgramFinder } from "../../program.js";
import { CLAUDE_CONFIG_ENV, CLAUDE_TOKEN_ENV, HOME_TOKEN_FILE, claudeHomeEnv } from "../owned/claudeEnv.js";
import { claudeProgram } from "../program.js";
import { shellQuote } from "./shellQuote.js";

export const GHOSTTY_APP = "/Applications/Ghostty.app";
const WORKTREE_FLAG = "--worktree";

/** What runs in the tab: resume an existing chat, or start a new one with a fixed id and its first prompt (null: it waits for one). */
export type TerminalChat =
  | { kind: "resume"; sessionId: string }
  | { kind: "new"; sessionId: string; prompt: string | null; model: string | null; worktree?: true };

/** `claudeBinary`: as configured; the tab gets the absolute path the lookup finds (`programs`: a test's own lookup). */
export type TerminalLaunch = { claudeHome: string; claudeBinary: string; permissionMode: PermissionMode; chat: TerminalChat; shell?: string; programs?: Pick<ProgramFinder, "find"> };

/** The command line for Ghostty and the environment entries (KEY=VALUE) it starts it with. */
export type TerminalCommand = { command: string; env: string[] };

/** True on a Mac with Ghostty installed: only there can a chat be opened in a visible terminal. */
export function canOpenTerminal(platform: NodeJS.Platform = process.platform, appPath: string = GHOSTTY_APP): boolean {
  return platform === "darwin" && existsSync(appPath);
}

/** The user's login shell from the account database; zsh, the macOS default, when there is none. */
export function loginShell(): string {
  const { shell } = userInfo();
  return shell === null || shell === "" ? "/bin/zsh" : shell;
}

function claudeArgs(launch: TerminalLaunch): string[] {
  const mode = ["--permission-mode", launch.permissionMode];
  const { chat } = launch;
  if (chat.kind === "resume") return ["--resume", chat.sessionId, ...mode];
  const model = chat.model === null ? [] : ["--model", chat.model];
  const prompt = chat.prompt === null ? [] : ["--", chat.prompt];
  // The same bare flag an owned start passes (flows.ts: extraArgs worktree null): Claude Code makes its own worktree in the folder.
  const worktree = chat.worktree === true ? [WORKTREE_FLAG] : [];
  return ["--session-id", chat.sessionId, ...mode, ...model, ...worktree, ...prompt];
}

/**
 * The account follows the home, also in a tab (#226). The tab is a login shell, and a shell profile may export a login
 * token for the default home; Claude Code prefers a token over the login of the home. So for another home the tab sets
 * the token from that home's token file, or removes the variable. The shell reads the file: no token is in a command line.
 */
function homeAccountPrefix(home: string | undefined): string {
  if (home === undefined) return "";
  const file = shellQuote(join(home, HOME_TOKEN_FILE));
  return `if [ -s ${file} ]; then export ${CLAUDE_TOKEN_ENV}="$(cat ${file})"; else unset ${CLAUDE_TOKEN_ENV}; fi; `;
}

/**
 * Claude Code's documented switch for the classic renderer, above the user's `tui` setting and CLAUDE_CODE_NO_FLICKER
 * (code.claude.com/docs/en/fullscreen, "Fullscreen by default" and "Research preview"). The fullscreen renderer draws
 * on the alternate screen and keeps no history: the top of a dialog taller than the tab can then never be read, so the
 * phone could not answer it (#254, #255). The classic renderer keeps the chat in the tab's own scrollback. Only the
 * chats this daemon opens in a tab get it; the user's own terminals keep their setting.
 */
export const CLASSIC_RENDERER_ENV = "CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN";

/**
 * The tab runs claude through the user's login shell, interactive, so their usual PATH (node, gh, ...) is there:
 * without it Ghostty starts the command with a bare PATH. The Claude home goes in as an environment entry; the classic
 * renderer is set after the shell's profile ran, so a profile cannot turn it off. The tab's PATH is not the daemon's,
 * so claude goes in as the absolute path the lookup found (agents/program.ts); a claude that is not found rejects
 * here, before a tab opens.
 */
export async function terminalCommand(launch: TerminalLaunch): Promise<TerminalCommand> {
  const program = await (launch.programs ?? programs).find(claudeProgram(launch.claudeBinary));
  const shell = launch.shell ?? loginShell();
  const home = claudeHomeEnv(launch.claudeHome, {}, undefined, () => null)[CLAUDE_CONFIG_ENV];
  const classic = `export ${CLASSIC_RENDERER_ENV}=1; `;
  const inner = homeAccountPrefix(home) + classic + ["exec", program, ...claudeArgs(launch)].map(shellQuote).join(" ");
  return { command: [shell, "-l", "-i", "-c", inner].map(shellQuote).join(" "), env: home === undefined ? [] : [`${CLAUDE_CONFIG_ENV}=${home}`] };
}
