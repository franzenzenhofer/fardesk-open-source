// The folders the New Session sheet offers (owner, 2026-11-25): the most used ones first, then the common places a chat
// starts in (the home folder, the usual code folders) even when no chat ran there yet. Each says its group (#214): a
// usual place ("place") or a used folder ("used"), so an app can show the places as their own group; the order is the
// one an older app shows.
import { existsSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, sep } from "node:path";
import type { RecentFolders, SessionSummary } from "../contract/schema.js";
import { isOpenable } from "../folders/skip.js";
import { isUnder } from "./visible.js";

/** Code folders a developer's chats usually start in, under the home folder. */
export const COMMON_CODE_FOLDERS: readonly string[] = ["dev", "Developer", "code", "projects", "src"];

/** Folders below these are the system's temporary ones: a chat there is a one-off. */
export const TEMP_ROOTS: readonly string[] = ["/tmp", "/private/tmp", "/var/folders", "/private/var/folders"];

/** A folder used once and not since this long is a one-off. */
export const ONE_OFF_AFTER_MS = 14 * 24 * 3_600_000;

type Used = { path: string; count: number; lastUsedAt: string };

/**
 * The tidy step of the used folders (#214), on a real machine: a folder that is gone is not offered, several used
 * folders inside one repository are offered once as its root, and one-off folders (under a hidden folder of the home
 * folder, under a temporary folder, or used once more than 14 days ago) come after the real project folders. A folder
 * under a protected or cloud folder is never looked at (folders/skip.ts) and stays as it is.
 */
export type Tidy = { home: string; temp: readonly string[]; nowMs: number };

/** The tidy step on this computer at `nowMs`: its home folder and temporary folders. */
export const tidyHere = (nowMs: number): Tidy => ({ home: homedir(), temp: [...TEMP_ROOTS, tmpdir()], nowMs });

/** Adds a use of `path` to the map: one more (or `count` more) and the newer of the two times. */
function addUse(byPath: Map<string, Used>, { path, count, lastUsedAt }: Used): void {
  const seen = byPath.get(path);
  if (seen === undefined) byPath.set(path, { path, count, lastUsedAt });
  else byPath.set(path, { path, count: seen.count + count, lastUsedAt: Date.parse(lastUsedAt) > Date.parse(seen.lastUsedAt) ? lastUsedAt : seen.lastUsedAt });
}

function usage(sessions: readonly Pick<SessionSummary, "cwd" | "updatedAt">[]): Used[] {
  const byPath = new Map<string, Used>();
  for (const { cwd, updatedAt } of sessions) addUse(byPath, { path: cwd, count: 1, lastUsedAt: updatedAt });
  return [...byPath.values()];
}

const byUse = (a: Used, b: Used): number => b.count - a.count || Date.parse(b.lastUsedAt) - Date.parse(a.lastUsedAt);

const isFolder = (path: string): boolean => existsSync(path) && statSync(path).isDirectory();

/** The nearest folder from `path` up that holds `.git`, below the home folder and the root; null when there is none. */
function repoRoot(path: string, home: string): string | null {
  for (let folder = path; folder !== home && folder !== sep && folder.includes(sep); folder = folder.slice(0, folder.lastIndexOf(sep)) || sep) {
    if (existsSync(join(folder, ".git"))) return folder;
  }
  return null;
}

function isOneOff(used: Used, tidy: Tidy): boolean {
  const hidden = isUnder(used.path, tidy.home) && used.path.slice(tidy.home.length).split(sep).some((part) => part.startsWith("."));
  const old = used.count === 1 && tidy.nowMs - Date.parse(used.lastUsedAt) > ONE_OFF_AFTER_MS;
  return hidden || old || tidy.temp.some((root) => isUnder(used.path, root));
}

/** The used folders after the tidy step: one per repository, none that is gone, the one-offs last. */
function tidied(used: readonly Used[], tidy: Tidy): Used[] {
  const byRoot = new Map<string, Used>();
  for (const entry of used) addUse(byRoot, isOpenable(entry.path) ? { ...entry, path: repoRoot(entry.path, tidy.home) ?? entry.path } : entry);
  const kept = [...byRoot.values()].filter((entry) => !isOpenable(entry.path) || isFolder(entry.path));
  return kept.toSorted((a, b) => Number(isOneOff(a, tidy)) - Number(isOneOff(b, tidy)) || byUse(a, b));
}

/** The home folder and the common code folders that exist on this machine. */
export function commonFolders(home: string = homedir(), exists: (path: string) => boolean = isFolder): string[] {
  return [home, ...COMMON_CODE_FOLDERS.map((name) => join(home, name))].filter(exists);
}

/** How many of the most used folders come before the common ones: the sheet shows only the first few. */
export const TOP_USED = 5;

/**
 * The most used folders first (ties: the newest), then every common folder not among them, then the rest of the used
 * ones; at most `limit` used ones. A common folder no chat used carries `now` as its time (the field is required; the
 * order of the list is what the app shows). With `tidy` the used folders are tidied first (a test daemon, whose chats
 * name invented folders, goes without).
 */
export type StartFolderRules = { limit: number; common: readonly string[]; now: string; tidy?: Tidy | null };

export function startFolders(sessions: readonly Pick<SessionSummary, "cwd" | "updatedAt">[], { limit, common, now, tidy = null }: StartFolderRules): RecentFolders {
  const counted = usage(sessions);
  const ordered = tidy === null ? counted.toSorted(byUse) : tidied(counted, tidy);
  const groupOf = (path: string): "place" | "used" => (common.includes(path) ? "place" : "used");
  const used = ordered.slice(0, limit).map(({ path, lastUsedAt }) => ({ path, lastUsedAt, group: groupOf(path) }));
  const listed = new Set(used.map((entry) => entry.path));
  const extra = common.filter((path) => !listed.has(path)).map((path) => ({ path, lastUsedAt: now, group: "place" as const }));
  return { folders: [...used.slice(0, TOP_USED), ...extra, ...used.slice(TOP_USED)] };
}
