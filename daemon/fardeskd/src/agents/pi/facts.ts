// A pi chat as the facts the core decorates into a SessionSummary (agent id, label, mute flag and colour are the core's).
import type { SessionStatus } from "../../contract/schema.js";
import { lastSentence } from "../../feed/lastSentence.js";
import { cleanForTitle, firstLine, truncate } from "../../feed/text.js";
import { READ_ONLY_CAPABILITIES, WORKING_SUMMARY, folderOf, ownedFacts } from "../chatFacts.js";
import type { Capability, SessionFacts } from "../types.js";
import type { PiFacts } from "./fold.js";
import type { OwnedState } from "./status.js";

export type FactsInput = {
  fold: PiFacts;
  home: string;
  status: SessionStatus;
  /** The pid of the pi process Fardesk started for this chat, and what it is doing; null for a chat started in a terminal. */
  owned: { pid: number | null; state: OwnedState } | null;
  /** When the file was last written. */
  writtenAtMs: number;
  /** Fardesk may start and resume chats itself (`agents.pi.rpc`). */
  rpc: boolean;
  maxChars: number;
};

/** What can be done with this chat right now: every chat is read; one Fardesk runs is also written to, interrupted and ended; an ended one can be resumed when Fardesk may start pi. */
export function capabilitiesOf({ status, owned, rpc }: Pick<FactsInput, "status" | "owned" | "rpc">): Capability[] {
  if (owned !== null) return [...READ_ONLY_CAPABILITIES, "message", ...(status === "working" ? (["interrupt"] as const) : []), "end"];
  return rpc && status === "ended" ? [...READ_ONLY_CAPABILITIES, "resume"] : [...READ_ONLY_CAPABILITIES];
}

function titleOf({ fold, maxChars }: FactsInput): string {
  const candidates = [fold.name ?? "", firstLine(fold.firstUserText ?? ""), folderOf(fold.cwd), fold.cwd].map(cleanForTitle);
  return truncate(candidates.find((text) => text !== "") ?? "pi", maxChars);
}

function summaryOf({ fold, status, maxChars }: FactsInput): string {
  const sentence = lastSentence(fold.lastAssistantText ?? "");
  if (sentence !== "") return truncate(sentence, maxChars);
  return status === "working" ? WORKING_SUMMARY : "";
}

function replyModeOf({ owned, status }: Pick<FactsInput, "owned" | "status">): SessionFacts["replyMode"] {
  if (owned !== null) return "composer";
  return status === "ended" ? "resume" : "takeover";
}

export function buildFacts(input: FactsInput): SessionFacts {
  const { fold, owned, status } = input;
  const updatedMs = Math.max(Date.parse(fold.startedAt), input.writtenAtMs);
  return {
    id: fold.id,
    title: titleOf(input),
    cwd: fold.cwd,
    status,
    ...ownedFacts(owned, status),
    replyMode: replyModeOf(input),
    capabilities: capabilitiesOf(input),
    summary: summaryOf(input),
    model: fold.model,
    home: input.home,
    startedAt: fold.startedAt,
    updatedAt: new Date(updatedMs).toISOString(),
  };
}
