/**
 * One run per key at a time: a call while the work of its key runs gets that work's promise instead of starting it a
 * second time (a retried request, a double tap). The rule of the owned attacher's `onceInFlight`
 * (agents/claude/owned/attacher.ts), for any work keyed by a string.
 */
export function oncePerKey<T>(): (key: string, work: () => Promise<T>) => Promise<T> {
  const running = new Map<string, Promise<T>>();
  return async (key, work) => {
    const current = running.get(key);
    if (current !== undefined) return current;
    const started = work().finally(() => { running.delete(key); });
    running.set(key, started);
    return started;
  };
}
