/**
 * The one bounded worker loop of the daemon: `run` is called for every item, with at most `limit` calls going at the
 * same time, the items taken in their order. It resolves once all are done; the first failure rejects the whole call,
 * like Promise.all, and calls already going still finish. `name` is the public function the limit was given to.
 */
async function runLimited<T>(
  name: string,
  items: readonly T[],
  limit: number,
  run: (item: T, index: number) => Promise<void>,
): Promise<void> {
  if (!Number.isInteger(limit) || limit < 1) throw new Error(`${name} needs a whole limit of at least 1, got ${limit}`);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      await run(items[index] as T, index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** `run` for every item with at most `limit` calls at a time. Allocates no result list. */
export async function forEachLimited<T>(items: readonly T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  await runLimited("forEachLimited", items, limit, (item) => run(item));
}

/** `work` applied to every item, with at most `limit` calls at a time; the results are in the items' order. */
export async function mapLimited<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  await runLimited("mapLimited", items, limit, async (item, index) => {
    results[index] = await work(item);
  });
  return results;
}
