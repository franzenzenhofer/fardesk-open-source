// Finds the Claude Code processes that ask something before their chat exists (sessions/startingChat.ts): a `claude` in a
// terminal, without a state file in any configured home, whose screen shows one of the known start questions.
//
// What it costs: the process table the typable watch reads anyway; for a process that fits, one look at its screen per
// watch, at most LOOKS times (a Ghostty read passes the clipboard). So a chat of a home Fardesk does not know, which
// fits too, is looked at LOOKS times and then left alone. A question found stays listed until its process registers or
// ends; the dialog itself is read again whenever a phone asks for it (screenDialogs.ts).
import { existsSync } from "node:fs";
import type { ClaudeHomeEntry } from "../../../config/claudeHomes.js";
import { homePaths } from "../../../config/claudeHomes.js";
import { folderOfProcess } from "../../../core/processFolder.js";
import { isProcessAlive } from "../../../core/processes.js";
import { ancestry, commandName } from "../../../core/processTree.js";
import type { ProcessInfo, ProcessTable } from "../../../core/processTree.js";
import { inTestSandbox } from "../../../core/sandbox.js";
import { startQuestionOf } from "../../../permissions/screenDialog.js";
import { listAllPanes, paneOf } from "../foreign/tmux.js";
import type { PaneRef } from "../foreign/tmux.js";
import { registryFileOf } from "../homes/layout.js";
import { readProcessFacts } from "../sessions/processFit.js";
import type { StartingChat } from "../sessions/startingChat.js";
import { ghosttyPlacement } from "./terminal.js";
import type { Placement, TerminalDeps } from "./terminal.js";
import { readTerminal } from "./terminalScreen.js";

/** How often the screen of a process that fits is read before it is left alone: the dialog may still be drawing. */
export const LOOKS = 3;
const PROGRAM = "claude";
/** The native build runs from a file named after its version. */
const VERSION_FILE = "/claude/versions/";

export type StartingChats = {
  /** The chats that wait at a start question, as of the last look; one whose process ended since is left out. */
  list(): readonly StartingChat[];
  look(table: ProcessTable): Promise<void>;
};

const isClaude = (info: ProcessInfo): boolean => commandName(info) === PROGRAM || info.command.includes(VERSION_FILE);
const hasTerminal = (info: ProcessInfo): boolean => !info.tty.startsWith("?");

/** Every `claude` in a terminal that no other `claude` started and that has no state file yet. */
function unregistered(table: ProcessTable, homes: readonly string[]): number[] {
  const fits = [...table.values()].filter((info) => isClaude(info) && hasTerminal(info) && !ancestry(table, info.pid).slice(1).some(isClaude));
  return fits.map((info) => info.pid).filter((pid) => !homes.some((home) => existsSync(registryFileOf(home, pid))));
}

async function terminalOf(deps: TerminalDeps, scan: { table: ProcessTable; panes: PaneRef[] }, pid: number): Promise<Placement | null> {
  const pane = paneOf(scan.panes, scan.table, pid);
  if (pane !== null) return { kind: "pane", pane: pane.pane, socket: pane.socket };
  // A test never looks into a Ghostty terminal of the person who runs it.
  return inTestSandbox() ? null : ghosttyPlacement(deps, scan.table, pid, null);
}

async function startingChatOf(deps: TerminalDeps, scan: { table: ProcessTable; panes: PaneRef[] }, pid: number): Promise<StartingChat | null> {
  const placement = await terminalOf(deps, scan, pid);
  const screen = placement === null ? null : await readTerminal(deps, placement);
  const asks = screen === null ? null : startQuestionOf(screen.text);
  if (asks === null) return null;
  const facts = readProcessFacts(pid);
  const cwd = await folderOfProcess(deps.run, pid);
  return facts === null || cwd === null ? null : { pid, cwd, startedAt: facts.startedAtMs, asks };
}

export function createStartingChats(deps: TerminalDeps, claudeHomes: readonly ClaudeHomeEntry[]): StartingChats {
  const known = new Map<number, { chat: StartingChat | null; looks: number }>();

  async function lookAt(scan: { table: ProcessTable; panes: PaneRef[] }, pid: number): Promise<void> {
    const looks = (known.get(pid)?.looks ?? 0) + 1;
    // Counted first: a read that throws is a look too, and must not come back for ever.
    known.set(pid, { chat: null, looks });
    const chat = await startingChatOf(deps, scan, pid).catch((error: unknown) => {
      deps.log.warn("starting_chat_unreadable", { pid, error: error instanceof Error ? error.message : String(error) });
      return null;
    });
    known.set(pid, { chat, looks });
    if (chat !== null) deps.log.info("starting_chat_found", { pid, asks: chat.asks });
  }

  return {
    list: () => [...known.values()].flatMap(({ chat }) => (chat !== null && isProcessAlive(chat.pid) ? [chat] : [])),
    async look(table): Promise<void> {
      const pids = unregistered(table, homePaths(claudeHomes));
      for (const pid of known.keys()) if (!pids.includes(pid)) known.delete(pid);
      const open = pids.filter((pid) => known.get(pid)?.chat == null && (known.get(pid)?.looks ?? 0) < LOOKS);
      if (open.length === 0) return;
      const scan = { table, panes: await listAllPanes(deps) };
      for (const pid of open) await lookAt(scan, pid);
    },
  };
}
