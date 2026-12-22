// One tracked Claude session inside its source, the source's context, and the pure helpers on entries.
import type { SessionFacts, SourceEvents } from "../../types.js";
import type { Activity, SessionSummary } from "../../../contract/schema.js";
import type { Tailer, TranscriptSummary } from "../transcript/index.js";
import type { LiveProcess } from "./claudeRegistry.js";
import type { EndedCache } from "./endedCache.js";
import type { StartingChat } from "./startingChat.js";
import type { StoreDeps } from "../../../sessions/storeDeps.js";
import type { TranscriptRef } from "./transcriptFiles.js";
import type { TranscriptScan } from "./transcriptScan.js";

export type StoreEntry = {
  id: string;
  process: LiveProcess | null;
  home: string | null;
  ref: TranscriptRef | null;
  summary: TranscriptSummary | null;
  cacheKey: string | null;
  tailer: Tailer | null;
  tailerPath: string | null;
  activities: Activity[];
  /** The broker held a request for the phone at the last look, and when the last such request went away (null: never). */
  hadPending: boolean;
  answeredAtMs: number | null;
  /** The status of the last summary built while the session was live (null: never seen live by this daemon). */
  lastLiveStatus: SessionSummary["status"] | null;
  /** When this daemon first saw the session's current turn working (epoch ms); null while it does not work. The stall clock starts no earlier. */
  workingSinceMs: number | null;
  wasWaiting: boolean;
  wasLive: boolean;
  /** Pid of the last registry read of this session, and how many polls in a row the process has been missing since. */
  lastPid: number | null;
  missedPolls: number;
  /** What the source knows about the session as of its last build; null: nothing to show yet. */
  current: SessionFacts | null;
};

export type StoreContext = {
  deps: StoreDeps;
  events: SourceEvents;
  entries: Map<string, StoreEntry>;
  /** When this store started watching (epoch ms): a row written after that is news, a row older is catch-up state. */
  watchingSinceMs: number;
  acceptingHomes: Set<string>;
  /** Registry files the last refresh could not read. */
  unreadable: number;
  scan: TranscriptScan;
  ended: EndedCache;
  /** Sessions that left their waiting state in the last refresh: the core is told after it published. */
  left: string[];
  /** Sessions still waiting after the grace that followed an answer from the phone: told after the publish, like `left`. */
  unconfirmed: string[];
  /** Whether the pid of a registry file runs the session that wrote it (see processFit.ts); absent: a live pid is enough. */
  isGenuineProcess?: ProcessCheck | undefined;
  /** The chats that wait at a question before Claude Code registered them (startingChat.ts), read on every refresh. */
  startingChats?: (() => readonly StartingChat[]) | undefined;
};

/** True when the process a registry file names is the one that wrote it. */
export type ProcessCheck = (process: LiveProcess) => boolean;

export const EMPTY_SUMMARY: TranscriptSummary = {
  title: null,
  summary: "",
  cwd: null,
  model: null,
  permissionMode: null,
  startedAt: null,
  updatedAt: null,
  pendingToolUse: false,
  backgroundTasks: 0,
  backgroundLaunches: [],
  contextTokens: null,
  cacheExpiresAt: null,
  lastTurnAt: null,
  tasks: null,
};

export function newEntry(id: string): StoreEntry {
  return {
    id,
    process: null,
    home: null,
    ref: null,
    summary: null,
    cacheKey: null,
    tailer: null,
    tailerPath: null,
    activities: [],
    hadPending: false,
    answeredAtMs: null,
    lastLiveStatus: null,
    workingSinceMs: null,
    wasWaiting: false,
    wasLive: false,
    lastPid: null,
    missedPolls: 0,
    current: null,
  };
}

export function cacheKeyOf(ref: TranscriptRef): string {
  return `${ref.mtimeMs}:${ref.sizeBytes}`;
}

// The rows of `next` that are new or changed compared with `previous` (matched by id).
export function diffActivities(previous: readonly Activity[], next: readonly Activity[]): Activity[] {
  const known = new Map(previous.map((activity) => [activity.id, JSON.stringify(activity)]));
  return next.filter((activity) => known.get(activity.id) !== JSON.stringify(activity));
}
