import { describe, expect, it } from "vitest";
import { sleep } from "../../../../test/support/env.js";
import { coalesced } from "./coalesce.js";

const TASK_MS = 40;

/** A task that takes a while and notes how many ran at once and how often it started. */
function slowTask(): { task: () => Promise<void>; started: () => number; mostAtOnce: () => number } {
  let started = 0;
  let now = 0;
  let most = 0;
  return {
    task: async (): Promise<void> => {
      started += 1;
      now += 1;
      most = Math.max(most, now);
      await sleep(TASK_MS);
      now -= 1;
    },
    started: () => started,
    mostAtOnce: () => most,
  };
}

describe("coalesced", () => {
  it("runs one at a time and at most one more behind it, however many calls come in (L8)", async () => {
    const { task, started, mostAtOnce } = slowTask();
    const refresh = coalesced(task);
    await Promise.all(Array.from({ length: 8 }, () => refresh()));
    expect(started()).toBe(2);
    expect(mostAtOnce()).toBe(1);
  });

  it("starts again for a call made after everything settled", async () => {
    const { task, started } = slowTask();
    const refresh = coalesced(task);
    await refresh();
    await refresh();
    expect(started()).toBe(2);
  });

  it("hands a failed run to its callers and keeps working afterwards", async () => {
    let calls = 0;
    const refresh = coalesced(async () => {
      calls += 1;
      await sleep(1);
      if (calls === 1) throw new Error("first run failed");
    });
    const first = refresh();
    const second = refresh();
    await expect(first).rejects.toThrow("first run failed");
    await expect(second).resolves.toBeUndefined();
    await expect(refresh()).resolves.toBeUndefined();
  });
});
