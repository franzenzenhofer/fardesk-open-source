// A query that looks like a path ("/..." or "~/...") lists the folders inside its last complete part whose names start
// with the rest (#214, feature "folder-browse"): "~/dev/far" lists the folders in ~/dev whose names start with "far",
// "~/dev/" all of them. One level only, the same skip rules as the scan (a protected or cloud folder is never opened,
// a hidden one is listed only when the typed rest starts with a dot), at most `limit` folders, and a bounded read.
import { opendirSync } from "node:fs";
import { join, resolve } from "node:path";
import { isOpenable, isSkipped } from "./skip.js";

/** At most this many entries of one folder are looked at, for at most this long: a huge or slow folder cannot hold the daemon. */
export const BROWSE_MAX_ENTRIES = 5000;
export const BROWSE_DEADLINE_MS = 1000;

/** How much of one folder is read; a test hands in smaller bounds and its own clock. */
export type Bounds = { maxEntries: number; deadlineMs: number; clock: () => number };

export const isPathQuery = (query: string): boolean => query.startsWith("/") || query.startsWith("~");

/** The folder to list and the start of the names, or null for a query that names no folder of this user ("~name"). */
export function splitPathQuery(query: string, home: string): { folder: string; prefix: string } | null {
  const path = query === "~" ? `${home}/` : query.startsWith("~/") ? `${home}${query.slice(1)}` : query;
  if (!path.startsWith("/")) return null;
  const cut = path.lastIndexOf("/");
  return { folder: resolve(path.slice(0, cut + 1)), prefix: path.slice(cut + 1) };
}

/** The names of the subfolders of `folder` that start with `prefix` (any case) and pass the skip rules, sorted by name. */
function childNames(folder: string, prefix: string, bounds: Bounds): string[] {
  const needle = prefix.toLowerCase();
  const wanted = (name: string): boolean => name.toLowerCase().startsWith(needle) && !isSkipped(name) && (needle.startsWith(".") || !name.startsWith("."));
  const names: string[] = [];
  let dir;
  try {
    dir = opendirSync(folder);
  } catch {
    return [];
  }
  try {
    const deadline = bounds.clock() + bounds.deadlineMs;
    for (let seen = 0; seen < bounds.maxEntries && bounds.clock() <= deadline; seen += 1) {
      const entry = dir.readSync();
      if (entry === null) break;
      if (entry.isDirectory() && wanted(entry.name)) names.push(entry.name);
    }
  } finally {
    dir.closeSync();
  }
  return names.toSorted((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}

/** The folders a path-like query lists, full paths, at most `limit`; none for a folder that is not there or may not be opened. */
export function browseFolders(query: string, limit: number, home: string, bounds: Partial<Bounds> = {}): string[] {
  const split = splitPathQuery(query, home);
  if (split === null || !isOpenable(split.folder)) return [];
  return childNames(split.folder, split.prefix, { maxEntries: BROWSE_MAX_ENTRIES, deadlineMs: BROWSE_DEADLINE_MS, clock: Date.now, ...bounds }).slice(0, limit).map((name) => join(split.folder, name));
}
