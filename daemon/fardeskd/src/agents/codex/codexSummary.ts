// A Codex chat as the contract SessionSummary. A pending approval is invisible in the files, so only a chat Fardesk runs
// through the app-server waits for an answer (`pending`, what the phone is asked). A chat is read only unless Fardesk can
// run Codex here (`writable`): then a chat Fardesk drives (`owned`) is written to, and an ended one can be resumed.
import { READ_ONLY_CAPABILITIES, WORKING_SUMMARY, folderOf, ownedFacts, runnableCapabilities, runnableReplyMode } from "../chatFacts.js";
import type { Capability, SessionFacts } from "../types.js";
import type { SessionStatus, SessionSummary } from "../../contract/schema.js";
import type { PendingKind } from "../../sessions/storeDeps.js";
import { lastSentence } from "../../feed/lastSentence.js";
import { cleanForTitle, firstLine, truncate } from "../../feed/text.js";
import type { CodexView } from "./codexSource.js";
import type { OwnedState } from "../ownedView.js";

/** The summary of a chat whose row of Codex's index cannot be read. */
const STALE_SUMMARY = "Uncertain: Codex's entry for this chat cannot be read. Read only for now.";
/** What stays possible with such a chat: reading it, and stopping or ending the process Fardesk itself runs. */
const STALE_CAPABILITIES: ReadonlySet<Capability> = new Set([...READ_ONLY_CAPABILITIES, "interrupt", "end"]);

export type CodexSummaryInput = {
  view: CodexView;
  maxChars: number;
  /** The turn state of a chat Fardesk runs; absent: not one of those. */
  owned?: { state: OwnedState; pid: number | null } | null;
  /** Fardesk can run Codex on this machine (the command answers, `codex.start` is on). */
  writable?: boolean;
  /** The chat Fardesk drives runs through the app-server: Codex asks the phone for approvals and answers. */
  asks?: boolean;
  /** What the phone is asked right now (only for a chat that `asks`). */
  pending?: PendingKind | null;
};

/** What can be done with this chat right now: every chat is read; one Fardesk drives is also written to and ended (and interrupted while a turn runs), and answered when it runs through the app-server; an ended one can be resumed. */
export function capabilitiesOf({ owned = null, writable = false, asks = false, view }: Pick<CodexSummaryInput, "owned" | "writable" | "asks" | "view">): Capability[] {
  if (!writable) return [...READ_ONLY_CAPABILITIES];
  const runnable = runnableCapabilities({ owned: owned !== null, working: owned?.state === "working", asks, resumable: view.status === "ended" });
  return view.stale ? runnable.filter((capability) => STALE_CAPABILITIES.has(capability)) : runnable;
}

/** A chat Fardesk drives shows what Fardesk knows (its own turn, what the phone is asked), not what the lock says: between two turns no process holds it. */
function statusOf({ view, owned = null, pending = null }: CodexSummaryInput): SessionStatus {
  if (owned === null) return view.status;
  return pending === null ? owned.state : "waiting";
}

function titleOf({ view, maxChars }: CodexSummaryInput, cwd: string): string {
  const { thread } = view;
  const candidates = [thread.name ?? "", thread.title, firstLine(thread.firstUserMessage), folderOf(cwd), cwd].map(cleanForTitle);
  return truncate(candidates.reduce((chosen, text) => (chosen === "" ? text : chosen), ""), maxChars);
}

function summaryOf(input: CodexSummaryInput): string {
  if (input.view.stale) return STALE_SUMMARY;
  const text = input.view.facts?.lastAssistantText;
  if (text !== undefined && text !== null && lastSentence(text) !== "") return truncate(lastSentence(text), input.maxChars);
  return statusOf(input) === "working" ? WORKING_SUMMARY : "";
}

const timesOf = ({ startedAtMs, updatedAtMs }: CodexView): Pick<SessionSummary, "startedAt" | "updatedAt"> => ({
  startedAt: new Date(Math.min(startedAtMs, updatedAtMs)).toISOString(),
  updatedAt: new Date(updatedAtMs).toISOString(),
});

/** null: the chat has no working folder (it cannot be shown as a session). */
export function buildCodexFacts(input: CodexSummaryInput): SessionFacts | null {
  const { view, owned = null } = input;
  const cwd = view.facts?.cwd ?? view.thread.cwd;
  if (cwd === "") return null;
  const status = statusOf(input);
  return {
    id: view.id,
    title: titleOf(input, cwd),
    cwd,
    status,
    // a turn that waits for the phone still runs: it can be stopped
    ...ownedFacts(owned, owned?.state ?? status),
    waitingFor: owned === null ? null : (input.pending ?? null),
    replyMode: runnableReplyMode(owned !== null, view.status),
    capabilities: capabilitiesOf(input),
    summary: summaryOf(input),
    model: view.facts?.model ?? view.thread.model,
    home: view.home,
    ...timesOf(view),
  };
}
