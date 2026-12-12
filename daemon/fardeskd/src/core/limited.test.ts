import { describe, expect, it } from "vitest";
import { sleep } from "../../test/support/env.js";
import { forEachLimited, mapLimited } from "./limited.js";

describe("forEachLimited", () => {
  it("never runs more than the limit at the same time and runs every item once, in order", async () => {
    let running = 0;
    let most = 0;
    const started: number[] = [];
    await forEachLimited([1, 2, 3, 4, 5, 6, 7], 2, async (item) => {
      started.push(item);
      running += 1;
      most = Math.max(most, running);
      await sleep(5);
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

/** Records how many calls run at once, for both adapters of the one worker loop. */
function activeCounter(): { enter: () => void; leave: () => void; most: () => number } {
  let running = 0;
  let most = 0;
  return {
    enter: (): void => { running += 1; most = Math.max(most, running); },
    leave: (): void => { running -= 1; },
    most: () => most,
  };
}

describe("mapLimited", () => {
  it("returns the results in the items' order although the calls finish out of order", async () => {
    const delays = [30, 1, 20, 1, 10];
    const result = await mapLimited(delays, 3, async (delay) => {
      await sleep(delay);
      return delay * 2;
    });
    expect(result).toEqual([60, 2, 40, 2, 20]);
  });

  it("resolves to an empty list for no items and refuses a limit that is not a whole number of at least 1", async () => {
    await expect(mapLimited([], 2, () => Promise.resolve(1))).resolves.toEqual([]);
    await expect(mapLimited([1], 0, () => Promise.resolve(1))).rejects.toThrow("at least 1");
    await expect(mapLimited([1], 1.5, () => Promise.resolve(1))).rejects.toThrow("at least 1");
    await expect(mapLimited([1], Number.NaN, () => Promise.resolve(1))).rejects.toThrow("at least 1");
  });

  it("with limit 1 runs one call at a time, in order", async () => {
    const active = activeCounter();
    const started: number[] = [];
    const result = await mapLimited([1, 2, 3, 4], 1, async (item) => {
      started.push(item);
      active.enter();
      await sleep(2);
      active.leave();
      return item;
    });
    expect(active.most()).toBe(1);
    expect(started).toEqual([1, 2, 3, 4]);
    expect(result).toEqual([1, 2, 3, 4]);
  });

  it("with a limit above the item count starts every item at once and no more", async () => {
    const active = activeCounter();
    const result = await mapLimited([1, 2, 3], 50, async (item) => {
      active.enter();
      await sleep(5);
      active.leave();
      return item;
    });
    expect(active.most()).toBe(3);
    expect(result).toEqual([1, 2, 3]);
  });

  it("rejects with the first failure", async () => {
    await expect(mapLimited([1, 2, 3], 2, (item) =>
      item === 2 ? Promise.reject(new Error("item 2 failed")) : Promise.resolve(item),
    )).rejects.toThrow("item 2 failed");
  });
});

describe("both adapters of the one worker loop", () => {
  const adapters: [string, (items: number[], limit: number, body: () => Promise<void>) => Promise<unknown>][] = [
    ["mapLimited", (items, limit, body): Promise<unknown> => mapLimited(items, limit, body)],
    ["forEachLimited", (items, limit, body): Promise<unknown> => forEachLimited(items, limit, body)],
  ];

  it.each(adapters)("%s never has more than the limit of calls active", async (_name, adapt) => {
    const active = activeCounter();
    await adapt(Array.from({ length: 40 }, (_, index) => index), 7, async () => {
      active.enter();
      await sleep(1);
      active.leave();
    });
    expect(active.most()).toBe(7);
  });

  it("names itself in the message of a bad limit, and forEachLimited takes a limit above the count", async () => {
    await expect(forEachLimited([1, 2], 50, () => Promise.resolve())).resolves.toBeUndefined();
    await expect(forEachLimited([1], 0, () => Promise.resolve())).rejects.toThrow("forEachLimited needs a whole limit of at least 1");
    await expect(mapLimited([1], 0, () => Promise.resolve(1))).rejects.toThrow("mapLimited needs a whole limit of at least 1");
  });
});
