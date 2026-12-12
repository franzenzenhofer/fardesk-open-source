// A bound for the per-process memories of a long-running daemon (a map or set keyed by session, request or process):
// without one they grow with every chat for months.

/** A Map or a Set: what `keepNewest` needs of it. */
export type Trimmable<K> = { readonly size: number; keys(): Iterable<K>; delete(key: K): boolean };

/** Drops the oldest keys (insertion order) until at most `max` are left. */
export function keepNewest<K>(entries: Trimmable<K>, max: number): void {
  for (const key of entries.keys()) {
    if (entries.size <= max) return;
    entries.delete(key);
  }
}
