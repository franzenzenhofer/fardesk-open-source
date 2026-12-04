/**
 * Runs `run` for every item with at most `limit` runs going at the same time, in the items' order, and resolves once
 * all are done. The first failure rejects the whole call, like Promise.all; runs already going still finish.
 */
export async function forEachLimited<T>(items: readonly T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  if (!Number.isInteger(limit) || limit < 1) throw new Error(`forEachLimited needs a whole limit of at least 1, got ${limit}`);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next] as T;
      next += 1;
      await run(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
