import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { sessionSummaryFixtures } from "../contract/fixturesSessions.js";
import { sessionSummarySchema } from "../contract/schema.js";
import { visibleSessions } from "./visible.js";
import type { ListRules } from "./visible.js";

const base = sessionSummarySchema.parse(sessionSummaryFixtures.working);
const ended = { ...base, status: "ended" as const, canStop: false, replyMode: "resume" as const };
const NOW = Date.parse("2026-11-16T12:00:00.000Z");
const daysAgo = (days: number): string => new Date(NOW - days * 86_400_000).toISOString();
const rules = (overrides: Partial<ListRules> = {}): ListRules => ({ now: NOW, endedWithinHours: 24 * 24, quietAfterHours: 72, maxEnded: 30, hiddenRoots: [], ...overrides });
const hoursAgo = (hours: number): string => new Date(NOW - hours * 3_600_000).toISOString();
const idle = { ...base, status: "idle" as const, canStop: false, background: 0 };
const ids = (sessions: { id: string }[]): string[] => sessions.map((session) => session.id);

describe("live sessions that went quiet", () => {
  const PINNED = { name: null, color: null, pinned: true, image: null };

  it("leaves the list when idle with no movement for the quiet limit, and stays when it moved since", () => {
    const sessions = [
      { ...idle, id: "idle-recent", updatedAt: hoursAgo(71) },
      { ...idle, id: "idle-quiet", updatedAt: hoursAgo(72) },
    ];
    expect(ids(visibleSessions(sessions, rules()))).toEqual(["idle-recent"]);
  });

  it("always lists a session that works, waits, runs something in the background or is pinned, however old", () => {
    const sessions = [
      { ...base, id: "working-old", updatedAt: daysAgo(30) },
      { ...idle, id: "waiting-old", status: "waiting" as const, waitingFor: "terminal" as const, updatedAt: daysAgo(30) },
      { ...idle, id: "background-old", background: 1, updatedAt: daysAgo(30) },
      { ...idle, id: "pinned-old", label: PINNED, updatedAt: daysAgo(30) },
      { ...idle, id: "quiet-old", updatedAt: daysAgo(30) },
    ];
    expect(ids(visibleSessions(sessions, rules()))).toEqual(["working-old", "waiting-old", "background-old", "pinned-old"]);
  });
});

describe("stopped chats", () => {
  it("leave the main list once they stopped more than the window ago (28 hours by default), pinned ones stay", () => {
    const folder = makeTempDir();
    const sessions = [
      { ...ended, id: "stopped-27h", cwd: folder, updatedAt: hoursAgo(27) },
      { ...ended, id: "stopped-29h", cwd: folder, updatedAt: hoursAgo(29) },
      { ...ended, id: "pinned-29h", cwd: folder, updatedAt: hoursAgo(29), label: { name: null, color: null, pinned: true, image: null } },
    ];
    expect(ids(visibleSessions(sessions, rules({ endedWithinHours: 28 })))).toEqual(["stopped-27h", "pinned-29h"]);
  });
});

describe("the helper chats of Fix it", () => {
  it("leave the list once they have ended, unless pinned; a running one stays", () => {
    const folder = makeTempDir();
    const named = (name: string, pinned = false): { name: string; color: null; pinned: boolean; image: null } => ({ name, color: null, pinned, image: null });
    const sessions = [
      { ...ended, id: "fix-ended", cwd: folder, updatedAt: hoursAgo(1), label: named("Fix it: Smear brush") },
      { ...ended, id: "fix-pinned", cwd: folder, updatedAt: hoursAgo(1), label: named("Fix it: Smear brush", true) },
      { ...base, id: "fix-running", cwd: folder, label: named("Fix it: Export") },
      { ...ended, id: "other-ended", cwd: folder, updatedAt: hoursAgo(1), label: named("Fixing the build") },
    ];
    expect(ids(visibleSessions(sessions, rules()))).toEqual(["fix-pinned", "fix-running", "other-ended"]);
  });
});

describe("visibleSessions", () => {
  it("hides only ended sessions whose folder is gone (real folders on disk)", () => {
    const folder = makeTempDir();
    const sessions = [
      { ...ended, id: "kept-ended", cwd: folder, updatedAt: daysAgo(1) },
      { ...ended, id: "hidden-ended", cwd: `${folder}/deleted-test-folder`, updatedAt: daysAgo(1) },
      { ...base, id: "kept-working", cwd: `${folder}/deleted-test-folder` },
    ];
    expect(ids(visibleSessions(sessions, rules()))).toEqual(["kept-ended", "kept-working"]);
  });

  it("lists ended sessions of the last 24 days only, and at most maxEnded of them, newest first, live ones always", () => {
    const folder = makeTempDir();
    const sessions = [
      { ...base, id: "live-old", cwd: folder, updatedAt: daysAgo(2) },
      { ...ended, id: "too-old", cwd: folder, updatedAt: daysAgo(25) },
      { ...ended, id: "older", cwd: folder, updatedAt: daysAgo(3) },
      { ...ended, id: "newest", cwd: folder, updatedAt: daysAgo(1) },
      { ...ended, id: "middle", cwd: folder, updatedAt: daysAgo(2) },
    ];
    expect(ids(visibleSessions(sessions, rules({ maxEnded: 2 })))).toEqual(["live-old", "newest", "middle"]);
  });

  it("keeps a pinned ended session past the age window, the cap and a missing folder", () => {
    const folder = makeTempDir();
    const pinned = { name: null, color: null, pinned: true, image: null };
    const sessions = [
      { ...ended, id: "pinned-old", cwd: folder, updatedAt: daysAgo(90), label: pinned },
      { ...ended, id: "pinned-gone", cwd: `${folder}/deleted-test-folder`, updatedAt: daysAgo(40), label: pinned },
      { ...ended, id: "unpinned-old", cwd: folder, updatedAt: daysAgo(90) },
      { ...ended, id: "newest", cwd: folder, updatedAt: daysAgo(1) },
      { ...ended, id: "second", cwd: folder, updatedAt: daysAgo(2) },
    ];
    expect(ids(visibleSessions(sessions, rules({ maxEnded: 1 })))).toEqual(["pinned-old", "pinned-gone", "newest"]);
  });

  it("checks folders newest first and stops after maxEnded kept sessions", () => {
    const folder = makeTempDir();
    const sessions = Array.from({ length: 200 }, (_, index) => ({
      ...ended,
      id: `ended-${index}`,
      cwd: folder,
      updatedAt: new Date(NOW - (index + 1) * 60_000).toISOString(),
    }));
    let lookups = 0;
    const folderExists = (path: string): boolean => {
      lookups += 1;
      return path === folder;
    };
    const shown = visibleSessions(sessions, rules({ maxEnded: 30, folderExists }));
    expect(shown).toHaveLength(30);
    expect(lookups).toBe(30);
  });

  it("leaves out a hidden ended session, also a pinned one, but never a live one", () => {
    const folder = makeTempDir();
    const pinned = { name: null, color: null, pinned: true, image: null };
    const sessions = [
      { ...ended, id: "hidden", cwd: folder, updatedAt: daysAgo(1) },
      { ...ended, id: "hidden-pinned", cwd: folder, updatedAt: daysAgo(1), label: pinned },
      { ...ended, id: "shown", cwd: folder, updatedAt: daysAgo(2) },
      { ...base, id: "live-again", cwd: folder },
    ];
    expect(ids(visibleSessions(sessions, rules({ hiddenIds: new Set(["hidden", "hidden-pinned", "live-again"]) })))).toEqual(["shown", "live-again"]);
  });

  it("hides ended sessions under the hidden roots (temp dirs, the coordinator folder) but never live ones", () => {
    const root = makeTempDir();
    const hidden = join(root, "coordinator");
    const project = join(root, "coordinator-app");
    mkdirSync(hidden);
    mkdirSync(project);
    const sessions = [
      { ...ended, id: "old-coordinator", cwd: hidden, updatedAt: daysAgo(1) },
      { ...ended, id: "sibling-project", cwd: project, updatedAt: daysAgo(1) },
      { ...base, id: "live-coordinator", cwd: hidden },
    ];
    expect(ids(visibleSessions(sessions, rules({ hiddenRoots: [hidden] })))).toEqual(["sibling-project", "live-coordinator"]);
  });
});
