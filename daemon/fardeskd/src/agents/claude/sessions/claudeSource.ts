// The Claude Code sessions as a session source: live processes (registry) + transcripts -> facts, kept current by the
// store's poll cycle and by one transcript tailer per live session. The core adds the overlays and publishes.
import type { SessionFacts, SessionSource, SourceEvents, SourceRecord } from "../../types.js";
import type { Activity, ActivityDetail } from "../../../contract/schema.js";
import { FardeskError } from "../../../core/errors.js";
import { createDetailBuilder } from "../transcript/index.js";
import type { TranscriptLine } from "../transcript/index.js";
import { createEndedCache } from "./endedCache.js";
import type { StoreDeps } from "../../../sessions/storeDeps.js";
import { rebuildEntry, refreshStore, stopTailer } from "./storeCycle.js";
import type { ProcessCheck, StoreContext, StoreEntry } from "./storeEntry.js";
import { createTranscriptScan } from "./transcriptScan.js";

type Shown = StoreEntry & { current: SessionFacts };

const isShown = (entry: StoreEntry | undefined): entry is Shown => entry?.current != null;

function shown(ctx: StoreContext, sessionId: string): Shown {
  const entry = ctx.entries.get(sessionId);
  if (!isShown(entry)) throw new FardeskError("not_found", `no session ${sessionId}`);
  return entry;
}

function linesOf(ctx: StoreContext, entry: Shown): TranscriptLine[] {
  if (entry.tailer !== null) return entry.tailer.lines();
  return entry.ref === null ? [] : ctx.ended.read(entry.ref, entry.current.cwd).lines;
}

function activitiesOf(ctx: StoreContext, entry: Shown): Activity[] {
  if (entry.tailer !== null) return entry.activities;
  return entry.ref === null ? [] : ctx.ended.read(entry.ref, entry.current.cwd).activities;
}

function recordOf(entry: Shown): SourceRecord {
  return { transcriptPath: entry.ref?.path ?? null, process: entry.process, permissionMode: entry.summary?.permissionMode ?? null, home: entry.home };
}

/** The feed and the detail of a session: read from its tailer while it is live, from the ended cache otherwise. */
function readSide(ctx: StoreContext): Pick<SessionSource, "activities" | "detail" | "lines"> {
  const buildDetail = createDetailBuilder();
  return {
    activities: (sessionId) => activitiesOf(ctx, shown(ctx, sessionId)),
    detail(sessionId, activityId, limits): ActivityDetail {
      const entry = shown(ctx, sessionId);
      return buildDetail(sessionId, linesOf(ctx, entry), activityId, { cwd: entry.current.cwd, ...limits });
    },
    lines: (sessionId) => linesOf(ctx, shown(ctx, sessionId)),
  };
}

/** What the last refresh found that the core is told only after it published: left waits, answers not taken (#204). */
function tellAfterPublish(ctx: StoreContext): void {
  const { left, unconfirmed } = ctx;
  ctx.left = [];
  ctx.unconfirmed = [];
  for (const id of left) ctx.deps.onLeftWaiting(id);
  for (const id of unconfirmed) ctx.deps.onAnswerUnconfirmed?.(id);
}

export type ClaudeSourceOptions = { isGenuineProcess?: ProcessCheck | undefined } & Pick<StoreContext, "startingChats">;

/** The Claude sessions of the homes in `deps.claudeHomes`; `events.changed` fires when a live transcript grew. */
export function createClaudeSessionSource(deps: StoreDeps, events: SourceEvents, options: ClaudeSourceOptions = {}): SessionSource {
  const ctx: StoreContext = { deps, events, entries: new Map(), watchingSinceMs: (deps.now ?? Date.now)(), acceptingHomes: new Set(), unreadable: 0, scan: createTranscriptScan(deps.transcriptScanMs ?? 0), ended: createEndedCache(), left: [], unconfirmed: [], ...options };
  return {
    ...readSide(ctx),
    refresh(full): void {
      if (full) ctx.scan.invalidate();
      refreshStore(ctx);
    },
    list: () => [...ctx.entries.values()].flatMap((entry) => (entry.current === null ? [] : [entry.current])),
    find: (sessionId) => ctx.entries.get(sessionId)?.current ?? undefined,
    unreadable: () => ctx.unreadable,
    present: () => [...ctx.entries.keys()],
    recompute(sessionId): void {
      const entry = ctx.entries.get(sessionId);
      if (entry !== undefined) rebuildEntry(ctx, entry);
    },
    record(sessionId): SourceRecord | undefined {
      const entry = ctx.entries.get(sessionId);
      return isShown(entry) ? recordOf(entry) : undefined;
    },
    afterPublish(): void {
      tellAfterPublish(ctx);
    },
    close(): void {
      for (const entry of ctx.entries.values()) stopTailer(entry);
    },
  };
}
