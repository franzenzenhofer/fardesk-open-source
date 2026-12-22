// Reads what a terminal shows (a tmux pane or a Ghostty terminal), for every answer that is typed only after a look.
import { linesAboveScreen, linesToRead, screenWithReach } from "../../../permissions/screenReach.js";
import { capturePane } from "../foreign/tmux.js";
import type { TmuxOptions } from "../foreign/tmux.js";
import type { Placement, TerminalDeps } from "./terminal.js";

export type PanePlacement = Extract<Placement, { kind: "pane" }>;

export const paneTarget = (deps: TerminalDeps, pane: PanePlacement): TmuxOptions => ({ tmuxBinary: deps.tmuxBinary, pane: pane.pane, socket: pane.socket, run: deps.run });

/**
 * What a terminal shows. `topUnread`: a dialog on it is taller than the terminal and the lines above the screen that it
 * reaches into could not be read (#254).
 */
export type ScreenRead = { text: string; topUnread: boolean };

/**
 * A pane's screen; when the dialog on it is taller than the pane, with exactly the lines of the history it reaches into,
 * taken only when the history ends with the same screen (screenReach.ts). Claude Code's fullscreen renderer keeps none.
 */
async function paneScreen(target: TmuxOptions): Promise<ScreenRead> {
  const screen = await capturePane(target);
  const linesAbove = linesToRead(screen);
  if (linesAbove === 0) return { text: screen, topUnread: linesAboveScreen(screen) > 0 };
  const reached = screenWithReach(screen, await capturePane({ ...target, linesAbove }));
  return reached === null ? { text: screen, topUnread: true } : { text: reached, topUnread: false };
}

/**
 * Ghostty's screen file holds its scrollback above the screen too (Ghostty 1.4: `write_screen_file` writes from the
 * oldest line of the history down), none on the alternate screen. Whether the top of a tall dialog is in it cannot be told
 * from the text, so a count of lines above names that reason when the check fails.
 */
async function ghosttyScreen(deps: TerminalDeps, terminalId: string): Promise<ScreenRead> {
  const text = await deps.ghostty.screen(terminalId);
  return { text, topUnread: linesAboveScreen(text) > 0 };
}

/** What the terminal shows now; null for a placement that has no screen to read (a plain tab, none). A failed read throws. */
export async function readTerminal(deps: TerminalDeps, placement: Placement): Promise<ScreenRead | null> {
  if (placement.kind === "pane") return paneScreen(paneTarget(deps, placement));
  if (placement.kind === "ghostty") return ghosttyScreen(deps, placement.terminalId);
  return null;
}
