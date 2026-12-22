// Which transcripts exist, without reading every file's dates on every poll. A full scan of all project folders
// costs one stat per transcript (20 ms for 1,405 files on 2026-11-23) and the store polls every second, although
// only the transcripts of live sessions change. So a full scan runs every `fullScanMs` and whenever the set of live
// sessions changes; in between only the files of the live sessions are looked at again.
import { join } from "node:path";
import { projectsDirOf } from "../homes/layout.js";
import { encodeProjectDir } from "./automation.js";
import type { HomedProcess } from "./storeSources.js";
import { describeTranscript, findTranscripts } from "./transcriptFiles.js";
import type { TranscriptRef } from "./transcriptFiles.js";

export type ScanRequest = { homes: readonly string[]; live: ReadonlyMap<string, HomedProcess>; now: number };

export type TranscriptScan = {
  /** Every known transcript, the newest file per session id. */
  refs(request: ScanRequest): TranscriptRef[];
  /** The next call scans everything (something outside the live sessions may have changed). */
  invalidate(): void;
};

type State = { byId: Map<string, TranscriptRef>; fullAt: number | null; liveKey: string };

function newestPerSession(refs: readonly TranscriptRef[]): Map<string, TranscriptRef> {
  const byId = new Map<string, TranscriptRef>();
  for (const ref of refs.toSorted((a, b) => b.mtimeMs - a.mtimeMs)) if (!byId.has(ref.sessionId)) byId.set(ref.sessionId, ref);
  return byId;
}

/** Where Claude Code writes the transcript of a session started in this folder. */
function expectedDir(home: string, cwd: string): string {
  return join(projectsDirOf(home), encodeProjectDir(cwd));
}

/** Looks again at the file of one live session: the one already known, else where a new session writes it. */
function lookAgain(state: State, sessionId: string, live: HomedProcess): void {
  const known = state.byId.get(sessionId);
  const home = known?.home ?? live.home;
  const ref = home === null ? null : describeTranscript(home, known?.projectDir ?? expectedDir(home, live.process.cwd), `${sessionId}.jsonl`);
  if (ref === null) state.byId.delete(sessionId);
  else state.byId.set(sessionId, ref);
}

export function createTranscriptScan(fullScanMs: number): TranscriptScan {
  const state: State = { byId: new Map(), fullAt: null, liveKey: "" };
  const fullScanDue = (now: number, liveKey: string): boolean => state.fullAt === null || liveKey !== state.liveKey || now - state.fullAt >= fullScanMs;
  return {
    refs({ homes, live, now }): TranscriptRef[] {
      const liveKey = [...live.keys()].sort().join(" ");
      if (fullScanDue(now, liveKey)) {
        state.byId = newestPerSession(homes.flatMap(findTranscripts));
        state.fullAt = now;
        state.liveKey = liveKey;
      } else {
        for (const [sessionId, process] of live) lookAgain(state, sessionId, process);
      }
      return [...state.byId.values()];
    },
    invalidate(): void {
      state.fullAt = null;
    },
  };
}
