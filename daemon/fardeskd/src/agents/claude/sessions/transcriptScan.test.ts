// The transcript scan on a real Claude home on disk: everything at a full scan, only the live sessions' files in between.
import { renameSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { createClaudeHome } from "../../../../test/support/claudeHome.js";
import type { ClaudeHome } from "../../../../test/support/claudeHome.js";
import type { LiveProcess } from "./claudeRegistry.js";
import type { HomedProcess } from "./storeSources.js";
import { createTranscriptScan } from "./transcriptScan.js";
import type { ScanRequest } from "./transcriptScan.js";

const FIXTURE = "01b-minimal-session";
const FULL_SCAN_MS = 10_000;
const T0 = 1_000_000;
const homes: ClaudeHome[] = [];

afterEach(() => {
  for (const home of homes.splice(0)) home.dispose();
});

function newHome(): ClaudeHome {
  const home = createClaudeHome();
  homes.push(home);
  return home;
}

const live = (home: ClaudeHome, sessionId: string, cwd = "/work/project"): [string, HomedProcess] => [sessionId, { home: home.dir, process: { sessionId, cwd } as LiveProcess }];
const request = (home: ClaudeHome, now: number, sessions: [string, HomedProcess][] = []): ScanRequest => ({ homes: [home.dir], live: new Map(sessions), now });
const sizes = (refs: { sessionId: string; sizeBytes: number }[]): Record<string, number> => Object.fromEntries(refs.map((ref) => [ref.sessionId, ref.sizeBytes]));

describe("the transcript scan", () => {
  it("finds every transcript at a full scan and sees a new file of an ended session only at the next one", () => {
    const home = newHome();
    const first = home.addTranscript({ fixture: FIXTURE });
    const scan = createTranscriptScan(FULL_SCAN_MS);
    expect(Object.keys(sizes(scan.refs(request(home, T0))))).toEqual([first.sessionId]);
    const second = home.addTranscript({ fixture: FIXTURE });
    expect(Object.keys(sizes(scan.refs(request(home, T0 + FULL_SCAN_MS - 1))))).toEqual([first.sessionId]);
    expect(Object.keys(sizes(scan.refs(request(home, T0 + FULL_SCAN_MS)))).sort()).toEqual([first.sessionId, second.sessionId].sort());
  });

  it("sees a live session's transcript grow between full scans, and leaves the others as they were", () => {
    const home = newHome();
    const running = home.addTranscript({ fixture: FIXTURE });
    const resting = home.addTranscript({ fixture: FIXTURE });
    const scan = createTranscriptScan(FULL_SCAN_MS);
    const sessions = [live(home, running.sessionId)];
    const before = sizes(scan.refs(request(home, T0, sessions)));
    home.appendLine(running.path, JSON.stringify({ type: "user", message: { content: "more" } }));
    home.appendLine(resting.path, JSON.stringify({ type: "user", message: { content: "more" } }));
    const after = sizes(scan.refs(request(home, T0 + 1000, sessions)));
    expect(after[running.sessionId]).toBeGreaterThan(before[running.sessionId] ?? 0);
    expect(after[resting.sessionId]).toBe(before[resting.sessionId]);
  });

  it("scans everything again when a session starts or ends, and when asked to", () => {
    const home = newHome();
    const first = home.addTranscript({ fixture: FIXTURE });
    const scan = createTranscriptScan(FULL_SCAN_MS);
    scan.refs(request(home, T0));
    const second = home.addTranscript({ fixture: FIXTURE });
    expect(Object.keys(sizes(scan.refs(request(home, T0 + 1, [live(home, first.sessionId)])))).sort()).toEqual([first.sessionId, second.sessionId].sort());
    const third = home.addTranscript({ fixture: FIXTURE });
    scan.invalidate();
    expect(scan.refs(request(home, T0 + 2, [live(home, first.sessionId)])).map((ref) => ref.sessionId)).toContain(third.sessionId);
  });

  it("finds the transcript a new live session writes after the scan, where Claude Code puts it for that folder", () => {
    const home = newHome();
    const sessionId = "17171717-1717-4171-8171-171717171717";
    const scan = createTranscriptScan(FULL_SCAN_MS);
    const sessions = [live(home, sessionId, "/work/my project")];
    expect(scan.refs(request(home, T0, sessions))).toEqual([]);
    home.addTranscript({ fixture: FIXTURE, sessionId, projectDir: "-work-my-project" });
    expect(scan.refs(request(home, T0 + 1000, sessions)).map((ref) => ref.sessionId)).toEqual([sessionId]);
  });

  it("drops a live session's transcript that was moved away, between full scans too", () => {
    const home = newHome();
    const { sessionId, path } = home.addTranscript({ fixture: FIXTURE });
    const scan = createTranscriptScan(FULL_SCAN_MS);
    const sessions = [live(home, sessionId)];
    expect(scan.refs(request(home, T0, sessions))).toHaveLength(1);
    renameSync(path, `${path}.moved-away`);
    expect(scan.refs(request(home, T0 + 1000, sessions))).toEqual([]);
  });
});
