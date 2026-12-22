import { chmodSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { createPauseStore } from "./pauseStore.js";

describe("pause store", () => {
  it("pauses, persists across a new instance, expires and resumes", () => {
    const path = join(makeTempDir(), "notification-pause.json");
    let now = new Date("2026-11-16T09:00:00.000Z");
    const store = createPauseStore(path, () => now);
    expect(store.pausedUntil()).toBeNull();
    expect(store.pause(60)).toBe("2026-11-16T10:00:00.000Z");
    expect(createPauseStore(path, () => now).isPaused()).toBe(true);
    now = new Date("2026-11-16T10:00:01.000Z");
    expect(createPauseStore(path, () => now).pausedUntil()).toBeNull();
    now = new Date("2026-11-16T09:00:00.000Z");
    expect(store.pause(0)).toBeNull();
    expect(createPauseStore(path, () => now).isPaused()).toBe(false);
  });
});

// #513: a change that could not be saved changes nothing, so the running daemon and a restarted one agree.
describe("pause store with a failing write", () => {
  it("keeps the pause as it was after a failed pause and a failed resume, and a retry survives and expires on time", () => {
    const folder = makeTempDir();
    const path = join(folder, "notification-pause.json");
    let now = new Date("2026-11-16T09:00:00.000Z");
    const store = createPauseStore(path, () => now);
    const unwritable = (minutes: number, still: string | null): void => {
      chmodSync(folder, 0o500);
      try {
        expect(() => store.pause(minutes)).toThrow();
      } finally {
        chmodSync(folder, 0o700);
      }
      expect([store.pausedUntil(), store.isPaused()]).toEqual([still, still !== null]);
      expect(createPauseStore(path, () => now).pausedUntil()).toBe(still);
    };
    unwritable(60, null);
    expect(store.pause(60)).toBe("2026-11-16T10:00:00.000Z");
    unwritable(0, "2026-11-16T10:00:00.000Z");
    unwritable(120, "2026-11-16T10:00:00.000Z");
    expect(store.pause(120)).toBe("2026-11-16T11:00:00.000Z");
    expect(createPauseStore(path, () => now).pausedUntil()).toBe("2026-11-16T11:00:00.000Z");
    now = new Date("2026-11-16T11:00:01.000Z");
    expect(createPauseStore(path, () => now).isPaused()).toBe(false);
  });
});
