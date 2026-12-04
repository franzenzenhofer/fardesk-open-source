import { describe, expect, it } from "vitest";
import { forEachLimited } from "./limited.js";

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe("forEachLimited", () => {
  it("never runs more than the limit at the same time and runs every item once, in order", async () => {
    let running = 0;
    let most = 0;
    const started: number[] = [];
    await forEachLimited([1, 2, 3, 4, 5, 6, 7], 2, async (item) => {
      started.push(item);
      running += 1;
      most = Math.max(most, running);
      await pause(5);
      running -= 1;
    });
    expect(most).toBe(2);
    expect(started).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("resolves at once for no items and refuses a limit below 1", async () => {
    await expect(forEachLimited([], 2, () => Promise.resolve())).resolves.toBeUndefined();
    await expect(forEachLimited([1], 0, () => Promise.resolve())).rejects.toThrow("at least 1");
  });

  it("rejects with the first failure", async () => {
    await expect(forEachLimited([1, 2, 3], 2, (item) =>
      item === 2 ? Promise.reject(new Error("item 2 failed")) : Promise.resolve(),
    )).rejects.toThrow("item 2 failed");
  });
});
