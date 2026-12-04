// The order of a name search (#214): every typed word must be in the folder's name; a name that starts with the typed
// letters comes before one that only contains them, a repository before a plain folder, a shallow folder before a deep
// one. Four comparisons, so no matcher library.
import { basename, sep } from "node:path";

export type Hit = { path: string; start: boolean; repo: boolean; depth: number };

/** The words of a query, in lower case. */
export const wordsOf = (query: string): string[] => query.toLowerCase().split(/\s+/).filter((word) => word !== "");

/** The hit for `path` when its name holds every word; null when one is missing. */
export function hitOf(path: string, words: readonly string[], repo: boolean): Hit | null {
  const name = basename(path).toLowerCase();
  if (!words.every((word) => name.includes(word))) return null;
  return { path, start: name.startsWith(words[0] ?? ""), repo, depth: path.split(sep).length };
}

/** Name start first; the order otherwise kept (the used folders keep theirs: most used first). */
export const byStart = (a: Hit, b: Hit): number => Number(b.start) - Number(a.start);

/** Name start, then repository, then shallow, then the path. */
export const byRank = (a: Hit, b: Hit): number =>
  byStart(a, b) || Number(b.repo) - Number(a.repo) || a.depth - b.depth || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
