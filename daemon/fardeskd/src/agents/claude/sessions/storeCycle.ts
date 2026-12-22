// The poll cycle of the session store: sync entries with the registry and the transcripts, then publish.
import { existsSync } from "node:fs";
import { registryFileOf } from "../homes/layout.js";
import { homeNameOfPath, homePaths } from "../../../config/claudeHomes.js";
import type { SessionFacts } from "../../types.js";
import { createTailer, summarise } from "../transcript/index.js";
import type { TranscriptSummary } from "../transcript/index.js";
import { createLiveTranscript } from "./liveTranscript.js";
import type { LiveChange } from "./liveTranscript.js";
import { buildSessionFacts, resolveCwd, resolveTimes } from "./status.js";
import { EMPTY_SUMMARY, cacheKeyOf, newEntry } from "./storeEntry.js";
import type { StoreContext, StoreEntry } from "./storeEntry.js";
import { readSummaryLines } from "./storeIo.js";
import { acceptsCrossSession } from "./crossSession.js";
import { errorCode, isProcessAlive } from "../../../core/processes.js";
import { readTaskFiles } from "./taskFiles.js";
import { collectProcesses, collectTranscripts } from "./storeSources.js";
import type { HomedProcess } from "./storeSources.js";
import type { TranscriptRef } from "./transcriptFiles.js";

/** How many registry polls a registry may still say "waiting" after the phone answered before that counts as a wait at the computer. */
const ANSWER_GRACE_POLLS = 3;

/**
 * True for a short while after the request the phone was asked went away: the registry needs a poll or two to follow.
 * A registry that still says "waiting" once the grace is over did not take the answer: the core is told (#204).
 */
function answeredJustNow(ctx: StoreContext, entry: StoreEntry, pending: boolean, now: number): boolean {
  if (entry.hadPending && !pending) entry.answeredAtMs = ctx.deps.waitsAtTerminal?.(entry.id) === true ? null : now;
  entry.hadPending = pending;
  if (entry.answeredAtMs === null) return false;
  if (now - entry.answeredAtMs < ANSWER_GRACE_POLLS * ctx.deps.registryPollMs) return true;
  entry.answeredAtMs = null;
  if (entry.process?.status === "waiting") ctx.unconfirmed.push(entry.id);
  return false;
}

/** A live session's task files (exact, kept by Claude Code itself) win over the fold of its transcript. */
function summaryWithTasks(entry: StoreEntry): TranscriptSummary {
  const summary = entry.summary ?? EMPTY_SUMMARY;
  const files = entry.process !== null && entry.home !== null ? readTaskFiles(entry.home, entry.id) : null;
  return files === null ? summary : { ...summary, tasks: files };
}

function buildFor(ctx: StoreContext, entry: StoreEntry): SessionFacts | null {
  const { deps } = ctx;
  const now = (deps.now ?? Date.now)();
  const pendingKind = deps.pendingKind(entry.id);
  const input = {
    id: entry.id,
    process: entry.process,
    summary: summaryWithTasks(entry),
    transcriptMtimeMs: entry.ref?.mtimeMs ?? null,
    owned: deps.isOwned?.(entry.id) ?? false,
    ownedBusy: deps.isBusy?.(entry.id) ?? false,
    pendingKind,
    answeredJustNow: answeredJustNow(ctx, entry, pendingKind !== null, now),
    ...(deps.stall === undefined ? {} : { stall: { now, ...deps.stall, workingSinceMs: entry.workingSinceMs } }),
    crossSessionAccepted: entry.home !== null && ctx.acceptingHomes.has(entry.home),
    home: entry.home === null ? null : homeNameOfPath(deps.claudeHomes, entry.home),
    typable: entry.process !== null && (deps.isTypable?.(entry.process.pid) ?? false),
    shellChildren: entry.process === null ? null : (deps.shellChildren?.(entry.process.pid) ?? null),
  };
  const cwd = resolveCwd(input);
  const times = resolveTimes(input);
  return entry.summary === null || cwd === null || times === null ? null : buildSessionFacts(input, cwd, times);
}

/** Remembers what a live session was doing, and marks an ended one that was in the middle of something when its process went away. */
function withEndMark(entry: StoreEntry, summary: SessionFacts | null): SessionFacts | null {
  if (summary === null) return null;
  if (summary.status !== "ended") {
    entry.lastLiveStatus = summary.status;
    return summary;
  }
  const { lastLiveStatus } = entry;
  return lastLiveStatus === "working" || lastLiveStatus === "waiting" ? { ...summary, endedWhile: lastLiveStatus } : summary;
}

/** The start of the turn as this daemon saw it: kept while the session works, set when it starts, gone when it stops (#236). */
function noteWorking(ctx: StoreContext, entry: StoreEntry, facts: SessionFacts | null): void {
  entry.workingSinceMs = facts?.status === "working" ? (entry.workingSinceMs ?? (ctx.deps.now ?? Date.now)()) : null;
}

/** Builds the facts of the session again from what is known now. */
export function rebuildEntry(ctx: StoreContext, entry: StoreEntry): void {
  entry.current = withEndMark(entry, buildFor(ctx, entry));
  noteWorking(ctx, entry, entry.current);
}

/** Builds the facts again and tells the core: the session changed between two refreshes. */
export function changeEntry(ctx: StoreContext, entry: StoreEntry): void {
  rebuildEntry(ctx, entry);
  ctx.events.changed(entry.id);
}

/**
 * `announce`: the transcript is new to a session that was already known (a chat started empty has no file until its
 * first prompt, and the file is born holding it): what it holds is news, the phone waits for exactly that row.
 */
function startTailer(ctx: StoreContext, entry: StoreEntry, at: { path: string; cwd: string; announce: boolean }): void {
  const { path, cwd, announce } = at;
  const live = createLiveTranscript({ cwd, summaryMaxChars: ctx.deps.summaryMaxChars });
  const sync = (): LiveChange => {
    const change = live.apply(tailer.lines());
    entry.activities = live.activities();
    entry.summary = live.summary();
    return change;
  };
  const tailer = createTailer({
    path,
    pollMs: ctx.deps.transcriptPollMs,
    log: ctx.deps.log,
    onLines: () => {
      const { changed, finished } = sync();
      for (const activity of changed) ctx.deps.bus.publish({ type: "activity", sessionId: entry.id, activity });
      // Each tool call is reported the first time its tool_result shows up.
      for (const call of finished) ctx.deps.onToolFinished?.(entry.id, call);
      changeEntry(ctx, entry);
    },
  });
  // The entry changes only once the tailer exists: a tailer that cannot start leaves it as it was, to be tried again.
  entry.tailer?.close();
  entry.tailer = tailer;
  entry.tailerPath = path;
  // What an older transcript already holds at the start is the state, not news: nothing is published or reported for it.
  // A row written after this store started watching is news even when its transcript is first seen only now (a chat
  // started through the daemon is born holding its prompt, usually before the first poll sees the process).
  const first = sync();
  for (const activity of first.changed) {
    if (announce || Date.parse(activity.ts) >= ctx.watchingSinceMs) ctx.deps.bus.publish({ type: "activity", sessionId: entry.id, activity });
  }
}

export function stopTailer(entry: StoreEntry): void {
  entry.tailer?.close();
  entry.tailer = null;
  entry.tailerPath = null;
  entry.activities = [];
}

/** A transcript that vanishes between the scan and the read (its folder was trashed) means the session is gone: null, quietly. */
function unlessVanished<T>(read: () => T): T | null {
  try {
    return read();
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
}

function syncLive(ctx: StoreContext, entry: StoreEntry, live: HomedProcess, ref: TranscriptRef | null): void {
  const { process, home } = live;
  const announce = entry.ref === null && entry.tailerPath === null && entry.summary !== null;
  entry.home = home;
  entry.process = process;
  entry.ref = ref;
  if (ref !== null && entry.tailerPath !== ref.path) {
    const started = unlessVanished(() => { startTailer(ctx, entry, { path: ref.path, cwd: process.cwd, announce }); return true; });
    if (started === null) entry.ref = null;
  }
  entry.summary ??= EMPTY_SUMMARY;
}

/** False when the transcript vanished: the session is not there any more. */
function syncEnded(ctx: StoreContext, entry: StoreEntry, ref: TranscriptRef, budget: { reads: number }): boolean {
  entry.home = ref.home;
  entry.process = null;
  entry.ref = ref;
  stopTailer(entry);
  const key = cacheKeyOf(ref);
  if (key === entry.cacheKey || budget.reads <= 0) return true;
  budget.reads -= 1;
  const lines = unlessVanished(() => readSummaryLines(ref));
  if (lines === null) return false;
  entry.cacheKey = key;
  entry.summary = summarise(lines, ctx.deps.summaryMaxChars);
  return true;
}

const MISSED_POLLS_BEFORE_GONE = 2;

/** Claude Code deletes its registry file when the session ends: a file that is gone (not just unreadable) is an end, not a partial write. */
function registryFileRemoved(entry: StoreEntry, pid: number): boolean {
  return entry.home !== null && !existsSync(registryFileOf(entry.home, pid));
}

/**
 * A live process missing from one poll may only be a registry file that could not be parsed (a partial write), so
 * it counts as gone when its pid is really dead or it stayed missing for two polls in a row (once per poll and entry).
 */
function goneConfirmed(entry: StoreEntry): boolean {
  entry.missedPolls += 1;
  const confirmed = entry.missedPolls >= MISSED_POLLS_BEFORE_GONE || entry.lastPid === null || registryFileRemoved(entry, entry.lastPid) || !isProcessAlive(entry.lastPid);
  if (confirmed) entry.missedPolls = 0;
  return confirmed;
}

/**
 * The entries whose live process is missing from this poll and not yet confirmed gone: they keep their process,
 * tailer and status for now, so the tool results written in between are still seen and reported.
 */
function heldLive(entries: ReadonlyMap<string, StoreEntry>, processes: ReadonlyMap<string, HomedProcess>): Set<string> {
  const held = new Set<string>();
  for (const entry of entries.values()) {
    if (entry.process !== null && !processes.has(entry.id) && !goneConfirmed(entry)) held.add(entry.id);
  }
  return held;
}

function leftWaiting(entry: StoreEntry): boolean {
  const waiting = entry.process?.status === "waiting";
  const live = entry.process !== null;
  if (entry.process !== null) {
    entry.missedPolls = 0;
    entry.lastPid = entry.process.pid;
  }
  const left = (entry.wasWaiting && !waiting) || (entry.wasLive && !live);
  entry.wasWaiting = waiting;
  entry.wasLive = live;
  return left;
}

function entryFor(ctx: StoreContext, id: string): StoreEntry {
  const entry = ctx.entries.get(id) ?? newEntry(id);
  ctx.entries.set(id, entry);
  return entry;
}

/** One bad session (a transcript that cannot be read, a folder that vanished mid-read) is logged and skipped: the others still update. */
function attempt<T>(ctx: StoreContext, on: { sessionId: string; step: string; fallback: T }, work: () => T): T {
  try {
    return work();
  } catch (error) {
    ctx.deps.log.warn("session_refresh_failed", { sessionId: on.sessionId, step: on.step, error: (error as Error).message });
    return on.fallback;
  }
}

export function refreshStore(ctx: StoreContext): void {
  const { deps, entries } = ctx;
  const homes = homePaths(deps.claudeHomes);
  ctx.acceptingHomes = new Set(homes.filter(acceptsCrossSession));
  const { byId: processes, unreadable } = collectProcesses(homes, ctx.isGenuineProcess, ctx.startingChats?.());
  ctx.unreadable = unreadable;
  const held = heldLive(entries, processes);
  const liveIds = new Set([...processes.keys(), ...held]);
  const found = ctx.scan.refs({ homes, live: processes, now: (deps.now ?? Date.now)() });
  const transcripts = collectTranscripts(found, liveIds, deps.limits.maxEnded);
  const budget = { reads: deps.limits.maxEndedReadsPerRefresh };
  for (const [id, process] of processes) attempt(ctx, { sessionId: id, step: "live", fallback: undefined }, () => { syncLive(ctx, entryFor(ctx, id), process, transcripts.get(id) ?? null); });
  for (const [id, ref] of transcripts) {
    if (liveIds.has(id)) continue;
    if (!attempt(ctx, { sessionId: id, step: "ended", fallback: true }, () => syncEnded(ctx, entryFor(ctx, id), ref, budget))) transcripts.delete(id);
  }
  const gone = [...entries.values()].filter((entry) => !liveIds.has(entry.id) && !transcripts.has(entry.id));
  for (const entry of gone) {
    entry.process = null;
    stopTailer(entry);
  }
  const left = [...entries.values()].filter((entry) => !held.has(entry.id) && leftWaiting(entry)).map((entry) => entry.id);
  for (const entry of gone) entries.delete(entry.id);
  for (const entry of entries.values()) attempt(ctx, { sessionId: entry.id, step: "build", fallback: undefined }, () => { rebuildEntry(ctx, entry); });
  ctx.left = [...ctx.left, ...left];
}
