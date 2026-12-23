// A real Claude Code chat (haiku) in a pane of a private tmux server, with a test daemon whose permission window is 2 s,
// for the real-model tests of answering a dialog at the computer (#204, #254).
//
// The chat gets only the test's hooks: `--setting-sources project` leaves out the user settings of the Claude home (and
// the hooks installed there), `--settings` adds the PermissionRequest hook of the test daemon and the renderer. Nothing
// in the home is changed; the chat's project folder goes to trash/ afterwards, like the other real-model tests.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildHookCommand } from "../../src/agents/claude/hooks/command.js";
import type { Activity } from "../../src/contract/schema.js";
import { CLAUDE_CONFIG_ENV } from "../../src/agents/claude/owned/claudeEnv.js";
import { hookSocket, startTestDaemon } from "./daemon.js";
import type { TestDaemon } from "./daemon.js";
import { makeTempDir, sleep, waitUntil } from "./env.js";
import { TEST_MODEL, claudeIsInstalled, installedClaude, registryEntriesIn } from "./owned.js";
import { CLAUDE_HOME, removeProjectFolders } from "./projectFolders.js";
import { createTmuxSandbox } from "./terminals.js";

const TRUST_OPTION = "Yes, I trust this folder";
const TRUST_TRIES = 20;
const KEY_PAUSE_MS = 500;

export type ChatStart = {
  prompt: string;
  permissionMode: "default" | "plan";
  /** Claude Code's renderer: "default" (classic, keeps the history) or "fullscreen" (alternate screen). */
  tui?: "default" | "fullscreen";
  width: number;
  height: number;
  /** True once the pane shows the chat at work (the trust question is handled on its own). */
  started: (screen: string) => boolean;
  /** More environment entries (KEY=VALUE) for claude, as a tab Fardesk opens sets them. */
  env?: readonly string[];
  /** Answers the folder trust question when it shows; without it the pointer is moved to Yes by hand. */
  onTrust?: () => Promise<void>;
};

export type RealTerminalChat = {
  daemon: TestDaemon;
  /** The chat's project folder. */
  cwd: string;
  /** The pane's screen now. */
  screen(): string;
  start(options: ChatStart): Promise<void>;
  /** Ends the chat (two Ctrl-C), the tmux server and the daemon; moves the project folder to trash/. */
  close(): Promise<void>;
};

/**
 * Set only when the run names a Claude home: an interactive Claude Code given CLAUDE_CONFIG_DIR reads its settings file
 * from that folder, and the default home keeps it beside it (~/.claude.json), so naming ~/.claude starts the first-run
 * screens (theme, login) instead of the chat.
 */
const configEnv = (): string => (process.env[CLAUDE_CONFIG_ENV] === undefined ? "" : `${CLAUDE_CONFIG_ENV}='${CLAUDE_HOME}'`);

export type Permission = Extract<Activity, { kind: "permission" }>;

/** The chat's request of `tool` that waits at the computer, once its reach (`typable`) is known; null before. */
export function permissionAtComputer(chat: RealTerminalChat, tool: string): { sessionId: string; request: Permission } | null {
  for (const session of chat.daemon.services.sessions().filter((candidate) => candidate.cwd === chat.cwd)) {
    const request = chat.daemon.services.activity(session.id, {}).items.find((item): item is Permission => item.kind === "permission" && item.tool === tool && item.state === "terminal");
    if (request?.typable !== undefined) return { sessionId: session.id, request };
  }
  return null;
}

/** The pane of the chat: keys and screen. `pane` is empty until the chat started. */
type Pane = { pane: string; keys: (...keys: string[]) => void; screen: () => string };

/** Moves the selection to "Yes, I trust this folder" and confirms it (keys sent the moment it shows are lost). */
async function trustFolder(at: Pane): Promise<void> {
  const selected = (): boolean => at.screen().split("\n").some((line) => line.includes("❯") && line.includes(TRUST_OPTION));
  for (let tries = 0; !selected(); tries += 1) {
    if (tries >= TRUST_TRIES) throw new Error(`the folder trust question did not take Down; the pane shows:\n${at.screen()}`);
    at.keys("Down");
    await sleep(KEY_PAUSE_MS);
  }
  at.keys("Enter");
  await waitUntil(() => !at.screen().includes(TRUST_OPTION), 30_000);
}

/** The shell command that starts the chat with only the test daemon's hook (and the renderer, when given). */
function chatCommand(daemon: TestDaemon, cwd: string, { prompt, permissionMode, tui, env = [] }: ChatStart): string {
  const folder = makeTempDir("fd-chat-settings-");
  const settings = join(folder, "settings.json");
  const promptFile = join(folder, "prompt.txt");
  const hook = { type: "command", command: buildHookCommand(hookSocket(daemon), 20), timeout: 30 };
  writeFileSync(settings, JSON.stringify({ ...(tui === undefined ? {} : { tui }), hooks: { PermissionRequest: [{ hooks: [hook] }] } }));
  writeFileSync(promptFile, prompt);
  return [
    `cd '${cwd}' &&`, `exec env ${configEnv()}`, ...env, installedClaude(),
    `--setting-sources project --settings '${settings}' --model ${TEST_MODEL} --permission-mode ${permissionMode} "$(cat '${promptFile}')"`,
  ].join(" ");
}

export async function openRealTerminalChat(folderPrefix: string): Promise<RealTerminalChat> {
  await claudeIsInstalled();
  const sandbox = createTmuxSandbox();
  const cwd = makeTempDir(folderPrefix);
  const daemon = await startTestDaemon({ claudeHomes: [CLAUDE_HOME], permissionTimeoutSeconds: 2, tmuxBinary: sandbox.binary, intervals: { registryPollMs: 200, transcriptPollMs: 100, pingMs: 60_000 } });
  const tmux = (...args: string[]): string => execFileSync(sandbox.binary, args, { encoding: "utf8" });
  const at: Pane = { pane: "", keys: (...keys) => { tmux("send-keys", "-t", at.pane, ...keys); }, screen: () => tmux("capture-pane", "-p", "-t", at.pane) };
  return {
    daemon,
    cwd,
    screen: at.screen,
    async start(options): Promise<void> {
      at.pane = sandbox.start(chatCommand(daemon, cwd, options), { width: options.width, height: options.height }).pane;
      await waitUntil(() => at.screen().includes(TRUST_OPTION) || options.started(at.screen()), 60_000).catch(() => {
        throw new Error(`neither the trust question nor the chat showed; the pane shows:\n${at.screen()}`);
      });
      if (at.screen().includes(TRUST_OPTION)) await (options.onTrust ?? (async (): Promise<void> => trustFolder(at)))();
    },
    async close(): Promise<void> {
      // Claude Code ends itself on two Ctrl-C (and removes its registry file); the tmux server goes after it.
      try {
        if (at.pane !== "") for (let press = 0; press < 2; press += 1) at.keys("C-c");
      } catch {
        // the chat ended already
      }
      await waitUntil(() => registryEntriesIn(cwd) === 0, 30_000).catch(() => undefined);
      sandbox.dispose();
      await daemon.close();
      removeProjectFolders(cwd);
    },
  };
}
