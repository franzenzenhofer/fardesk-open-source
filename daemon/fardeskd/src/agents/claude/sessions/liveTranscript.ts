// The rows and the summary of one live (tailed) transcript, brought up to date on every append. Mapping a transcript
// is a whole-list job (tool results join their calls, runs of lookups merge), so the cost of the naive way grows with
// the chat: 14 ms per new line at 10,000 lines (2026-11-23). Here the old part is frozen once it is settled and only
// the recent part is mapped again, so a new line costs the same in a long chat as in a short one.
import type { Activity } from "../../../contract/schema.js";
import { finishedToolCalls, isSettled, mapActivities, startsTurn, summarise } from "../transcript/index.js";
import type { FinishedToolCall, TranscriptLine, TranscriptSummary } from "../transcript/index.js";
import { diffActivities } from "./storeEntry.js";

/** The recent part is cut down to about `keep` lines once it is longer than `max`. */
export type TailLimits = { max: number; keep: number };
export const DEFAULT_TAIL_LIMITS: TailLimits = { max: 600, keep: 200 };

export type LiveTranscriptOptions = { cwd: string; summaryMaxChars: number; tail?: TailLimits };

/** What one append changed: the rows that are new or differ, and the tool calls whose result just arrived. */
export type LiveChange = { changed: Activity[]; finished: FinishedToolCall[] };

export type LiveTranscript = {
  /** Takes the whole line list of the tailer (it only ever grows) and answers what changed since the last call. */
  apply(lines: readonly TranscriptLine[]): LiveChange;
  activities(): Activity[];
  summary(): TranscriptSummary | null;
};

type State = {
  /** Rows of the lines before `cut`: settled, they never change again. */
  frozen: Activity[];
  /** Index of the first line that is still mapped on every append. */
  cut: number;
  recent: Activity[];
  all: Activity[];
  summary: TranscriptSummary | null;
  finishedIds: Set<string>;
  /** The recent part is looked at for a new cut only once it has grown to this many lines. */
  nextCutAt: number;
  /** How many lines the last `apply` was given: fewer now means the source started over. */
  appliedLines: number;
  /** The first line the last `apply` was given. */
  firstLine: TranscriptLine | undefined;
};

/** Checking a cut reads everything before it: a few tries per look keep that bounded when a tool runs for very long. */
const MAX_CUTS_TRIED = 8;

const sameRows = (a: readonly Activity[], b: readonly Activity[]): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The newest line the recent part can be cut at, or null: a line that starts a turn, with everything before it
 * settled, and proven by mapping both halves that the cut changes no row.
 */
function findCut(recentLines: readonly TranscriptLine[], whole: readonly Activity[], cwd: string, keep: number): { at: number; rows: Activity[] } | null {
  let tried = 0;
  for (let at = recentLines.length - keep; at > 0 && tried < MAX_CUTS_TRIED; at -= 1) {
    const line = recentLines[at];
    if (line === undefined || !startsTurn(line)) continue;
    tried += 1;
    const before = recentLines.slice(0, at);
    if (!isSettled(before)) continue;
    const rows = mapActivities(before, { cwd });
    return sameRows([...rows, ...mapActivities(recentLines.slice(at), { cwd })], whole) ? { at, rows } : null;
  }
  return null;
}

function restartState(state: State, nextCutAt: number): void {
  state.frozen = [];
  state.cut = 0;
  state.recent = [];
  state.nextCutAt = nextCutAt;
}

/**
 * The source started over (#287): it gives fewer lines than before (emptied, shrunk), or its first line is another
 * object. The tailer only ever appends to its list and parses a new object for every line it reads, so a list that
 * begins with another object holds the lines of a new file, also when they are as many or more than before.
 */
function startedOver(state: State, lines: readonly TranscriptLine[]): boolean {
  return lines.length < state.appliedLines || (state.appliedLines > 0 && lines[0] !== state.firstLine);
}

/** Notes the lines an `apply` is given; the frozen rows of a source that started over belong to lines that are gone. */
function takeLines(state: State, lines: readonly TranscriptLine[], tail: TailLimits): void {
  if (startedOver(state, lines)) restartState(state, tail.max);
  state.appliedLines = lines.length;
  state.firstLine = lines[0];
}

export function createLiveTranscript({ cwd, summaryMaxChars, tail = DEFAULT_TAIL_LIMITS }: LiveTranscriptOptions): LiveTranscript {
  const state: State = { frozen: [], cut: 0, recent: [], all: [], summary: null, finishedIds: new Set(), nextCutAt: tail.max, appliedLines: 0, firstLine: undefined };
  const freezeSettledPart = (recentLines: readonly TranscriptLine[]): void => {
    if (recentLines.length < state.nextCutAt) return;
    const found = findCut(recentLines, state.recent, cwd, tail.keep);
    // No cut yet (a tool still runs across every candidate): look again when the recent part grew by another `keep` lines.
    state.nextCutAt = found === null ? recentLines.length + tail.keep : tail.max;
    if (found === null) return;
    state.frozen = [...state.frozen, ...found.rows];
    state.recent = state.recent.slice(found.rows.length);
    state.cut += found.at;
  };
  return {
    apply(lines): LiveChange {
      takeLines(state, lines, tail);
      const recentLines = lines.slice(state.cut);
      const previous = state.recent;
      state.recent = mapActivities(recentLines, { cwd });
      state.all = [...state.frozen, ...state.recent];
      state.summary = summarise(lines, summaryMaxChars, { cwd, activities: state.all });
      const finished = finishedToolCalls(recentLines).filter((call) => !state.finishedIds.has(call.id));
      for (const call of finished) state.finishedIds.add(call.id);
      const changed = diffActivities(previous, state.recent);
      freezeSettledPart(recentLines);
      return { changed, finished };
    },
    activities: () => state.all,
    summary: () => state.summary,
  };
}
