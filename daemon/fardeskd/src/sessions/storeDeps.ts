// What the session store, and every agent source it multiplexes, is handed by the core.
import type { AutoColourStore } from "../colour/autoColourStore.js";
import type { ClaudeHomeEntry } from "../config/claudeHomes.js";
import type { SessionLabel, WaitingReason } from "../contract/schema.js";
import type { Bus } from "../core/bus.js";
import type { Logger } from "../core/log.js";
import type { FinishedToolCall } from "../feed/toolCall.js";
import type { FamilyStore } from "./familyStore.js";

/** What the broker holds open for the phone to answer. */
export type PendingKind = Exclude<WaitingReason, "terminal">;

export type StoreDeps = {
  /** Read on every poll: the list is replaced in place when the config is reloaded. The legacy config section of the first agent. */
  claudeHomes: ClaudeHomeEntry[];
  /** The legacy config section of the second agent: its homes, read on every poll. Absent: that agent is off. */
  codexHomes?: ClaudeHomeEntry[] | undefined;
  bus: Bus;
  log: Logger;
  registryPollMs: number;
  transcriptPollMs: number;
  summaryMaxChars: number;
  limits: { maxEnded: number; maxEndedReadsPerRefresh: number; maxFolders: number };
  /** Fardesk runs this session itself. Absent: the agent has no such sessions. */
  isOwned?(sessionId: string): boolean;
  /** A turn of a session Fardesk runs is going on. */
  isBusy?(sessionId: string): boolean;
  pendingKind(sessionId: string): PendingKind | null;
  /** A request of the session timed out and its dialog still waits at the computer. */
  waitsAtTerminal?(sessionId: string): boolean;
  isMuted(sessionId: string): boolean;
  labelOf(sessionId: string): SessionLabel;
  /** The daemon's automatic colour per session, assigned once and kept. */
  autoColors: AutoColourStore;
  /** The waits at the computer the owner dismissed (#260), pruned to the waits that go on after every refresh. Absent: none. */
  dismissals?: {
    isDismissed(sessionId: string, attentionId: string): boolean;
    keepCurrent(current: ReadonlyMap<string, string | undefined>, present: ReadonlySet<string>): void;
  };
  /** The family of every chat (sessions/familyStore.ts). Absent: no chat has a family (a bare store in a test). */
  families?: FamilyStore;
  /** The terminal of this process can be typed into (tmux pane or Ghostty terminal): replies need no inbox. */
  isTypable?(pid: number): boolean;
  /** How many shell processes this Claude process has as children (a background Bash or Monitor runs as one); null = not read yet. */
  shellChildren?(pid: number): number | null;
  /** How often every project folder is scanned for transcripts; in between only the files of live sessions are looked at. Absent: on every poll. */
  transcriptScanMs?: number;
  /** The limits after which a working session without movement counts as stalled; absent: never. */
  stall?: { afterMs: number; toolAfterMs: number };
  /** The used folders are tidied (sessions/startFolders.ts): gone ones dropped, one per repository, one-offs last. */
  tidyFolders?: boolean;
  /** The common start folders offered on top of the used ones (sessions/startFolders.ts); a test hands in its own. */
  commonFolders?: () => string[];
  /** The clock of the stall and answer-grace rules; a parameter so a test can move time. */
  now?: () => number;
  /** The session left its waiting state or its process ended: nothing the phone was asked is answerable any more. */
  onLeftWaiting: (sessionId: string) => void;
  /**
   * The registry still says the session waits after the grace that followed an answer from the phone (#204): the
   * answer did not reach the dialog at the computer. Absent: nothing is done about it.
   */
  onAnswerUnconfirmed?: (sessionId: string) => void;
  /** The transcript holds a tool call's result: a pending request for exactly that call is moot. */
  onToolFinished?: (sessionId: string, call: FinishedToolCall) => void;
};
