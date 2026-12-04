// Finds folders by name: recently used ones first, then git repos, then plain folders under the scan roots (rank.ts says
// the order inside each). A query that looks like a path lists the folders in that folder instead (browse.ts).
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { FolderSearch, RecentFolders } from "../contract/schema.js";
import { browseFolders, isPathQuery } from "./browse.js";
import { byRank, byStart, hitOf, wordsOf } from "./rank.js";
import type { Hit } from "./rank.js";
import { isScannable } from "./skip.js";

export const DEFAULT_FOLDER_LIMIT = 10;
export const MAX_FOLDER_LIMIT = 30;
export const SCAN_CACHE_MS = 10_000;
export const scanRootSchema = z.strictObject({ dir: z.string().min(1), depth: z.number().int().min(1).max(6) });
export type ScanRoot = z.infer<typeof scanRootSchema>;

/** The default `folders.scanRoots` of config.json: the usual project folders three levels deep, the home folder two. */
export const DEFAULT_SCAN_ROOTS: ScanRoot[] = [
  { dir: "~/dev", depth: 3 },
  { dir: "~/code", depth: 3 },
  { dir: "~/src", depth: 3 },
  { dir: "~/projects", depth: 3 },
  { dir: "~", depth: 2 },
];

/** The default roots with `~` replaced by the given home folder. */
export const defaultScanRoots = (home: string): ScanRoot[] =>
  DEFAULT_SCAN_ROOTS.map((root) => ({ ...root, dir: root.dir === "~" ? home : join(home, root.dir.slice(2)) }));

/** The scan roots in words, for the coordinator's tool description: "~/dev, ~/code (three levels), the home folder (two levels)". */
export const describeScanRoots = (roots: ScanRoot[]): string =>
  roots.map((root) => `${root.dir} (${root.depth} ${root.depth === 1 ? "level" : "levels"})`).join(", ");

/** `home`: where "~" of a path-like query points; the real home folder unless a test hands in its own. */
export type FolderSearchDeps = { recent: () => RecentFolders; roots: ScanRoot[]; now: () => number; home?: () => string };
export type FolderSearcher = { search(query: string, limit: number): FolderSearch };
type Scan = { repos: string[]; plain: string[] };

function subfolders(folder: string): string[] {
  try {
    return readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && isScannable(entry.name))
      .map((entry) => join(folder, entry.name));
  } catch {
    return [];
  }
}

function walk(folder: string, depth: number, maxDepth: number, found: Set<string>): void {
  if (depth > maxDepth) return;
  for (const child of subfolders(folder)) {
    found.add(child);
    walk(child, depth + 1, maxDepth, found);
  }
}

export function scanFolders(roots: ScanRoot[]): Scan {
  const found = new Set<string>();
  for (const root of roots) walk(root.dir, 1, root.depth, found);
  const all = [...found].toSorted();
  const isRepo = (path: string): boolean => existsSync(join(path, ".git"));
  return { repos: all.filter(isRepo), plain: all.filter((path) => !isRepo(path)) };
}

/** Every folder of a name query, used ones first (most used first), then the ones the scan found, each in the order of rank.ts. */
function byName(used: readonly string[], scan: Scan, query: string): { path: string; recent: boolean }[] {
  const words = wordsOf(query);
  const hits = (paths: readonly string[], repo: boolean): Hit[] => paths.flatMap((path) => hitOf(path, words, repo) ?? []);
  const recent = hits(used, false).toSorted(byStart);
  const known = new Set(recent.map((hit) => hit.path));
  const found = [...hits(scan.repos, true), ...hits(scan.plain, false)].filter((hit) => !known.has(hit.path)).toSorted(byRank);
  return [...recent.map(({ path }) => ({ path, recent: true })), ...found.map(({ path }) => ({ path, recent: false }))];
}

export function createFolderSearcher(deps: FolderSearchDeps): FolderSearcher {
  let cache: { at: number; scan: Scan } | null = null;
  const scan = (): Scan => {
    const at = deps.now();
    if (cache === null || at - cache.at >= SCAN_CACHE_MS) cache = { at, scan: scanFolders(deps.roots) };
    return cache.scan;
  };
  return {
    search(query, limit): FolderSearch {
      const used = deps.recent().folders.map((folder) => folder.path);
      if (!isPathQuery(query)) return { folders: byName(used, scan(), query).slice(0, limit) };
      const known = new Set(used);
      return { folders: browseFolders(query, limit, (deps.home ?? homedir)()).map((path) => ({ path, recent: known.has(path) })) };
    },
  };
}
