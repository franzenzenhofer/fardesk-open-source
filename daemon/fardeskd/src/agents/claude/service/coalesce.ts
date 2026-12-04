/**
 * Wraps a task so that overlapping calls do not pile up: one run at a time, and at most one more waiting behind it.
 * A call made while a run is going shares the next run (which starts after this one ended, so it sees newer facts);
 * further calls share that same waiting run. Every caller gets the outcome of the run it joined.
 */
export function coalesced(task: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let waiting: Promise<void> | null = null;
  const start = (): Promise<void> => {
    const run = task().finally(() => { running = null; });
    running = run;
    return run;
  };
  return (): Promise<void> => {
    if (running === null) return start();
    waiting ??= running.then(() => undefined, () => undefined).then(() => {
      waiting = null;
      return start();
    });
    return waiting;
  };
}
