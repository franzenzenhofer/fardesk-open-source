import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { ONE_OFF_AFTER_MS, TOP_USED, commonFolders, startFolders, tidyHere } from "./startFolders.js";
import type { Tidy } from "./startFolders.js";

const NOW = "2026-11-25T12:00:00.000Z";
const at = (minute: number): string => `2026-11-25T10:${String(minute).padStart(2, "0")}:00.000Z`;
const chat = (cwd: string, minute: number): { cwd: string; updatedAt: string } => ({ cwd, updatedAt: at(minute) });

describe("startFolders", () => {
  it("puts the most used folders first, ties to the newest, and keeps each one's newest time", () => {
    const folders = startFolders([chat("/a", 1), chat("/b", 5), chat("/a", 3), chat("/c", 9)], { limit: 10, common: [], now: NOW }).folders;
    expect(folders).toEqual([{ path: "/a", lastUsedAt: at(3), group: "used" }, { path: "/c", lastUsedAt: at(9), group: "used" }, { path: "/b", lastUsedAt: at(5), group: "used" }]);
  });

  it("puts the common folders right after the top used ones, once, and the rest of the used ones after them", () => {
    const used = Array.from({ length: TOP_USED + 2 }, (_, index) => chat(`/u${index}`, index));
    const paths = startFolders(used, { limit: 20, common: ["/home", "/u6"], now: NOW }).folders.map((folder) => folder.path);
    expect(paths).toEqual(["/u6", "/u5", "/u4", "/u3", "/u2", "/home", "/u1", "/u0"]);
  });

  it("caps the used folders at the limit but always offers the common ones", () => {
    const paths = startFolders([chat("/a", 1), chat("/b", 2), chat("/c", 3)], { limit: 2, common: ["/home"], now: NOW }).folders.map((folder) => folder.path);
    expect(paths).toEqual(["/c", "/b", "/home"]);
  });
});

describe("commonFolders", () => {
  it("offers the home folder and the code folders that exist, never one that does not", () => {
    const home = makeTempDir("fd-home-");
    mkdirSync(join(home, "dev"));
    mkdirSync(join(home, "projects"));
    expect(commonFolders(home)).toEqual([home, join(home, "dev"), join(home, "projects")]);
  });
});

describe("the groups of the start folders (#214)", () => {
  it("names each usual place a place, also when chats ran there, and every other folder used, in the order an older app shows", () => {
    const used = [chat("/home", 9), chat("/home", 8), chat("/work/app", 1)];
    expect(startFolders(used, { limit: 10, common: ["/home", "/home/dev"], now: NOW }).folders).toEqual([
      { path: "/home", lastUsedAt: at(9), group: "place" },
      { path: "/work/app", lastUsedAt: at(1), group: "used" },
      { path: "/home/dev", lastUsedAt: NOW, group: "place" },
    ]);
  });
});

describe("the tidy step of the used folders (#214)", () => {
  const NOW_MS = Date.parse(NOW);
  const daysAgo = (days: number): string => new Date(NOW_MS - days * 24 * 3_600_000).toISOString();
  type Rig = { home: string; tidy: Tidy; folder(path: string, repo?: boolean): string };
  const rig = (): Rig => {
    const home = makeTempDir("fd-home-");
    const folder = (path: string, repo = false): string => {
      mkdirSync(join(home, path, repo ? ".git" : ""), { recursive: true });
      return join(home, path);
    };
    return { home, tidy: { home, temp: [join(home, "scratch-tmp")], nowMs: NOW_MS }, folder };
  };
  const tidied = (r: Rig, sessions: { cwd: string; updatedAt: string }[], limit = 20): string[] =>
    startFolders(sessions, { limit, common: [], now: NOW, tidy: r.tidy }).folders.map((entry) => entry.path.slice(r.home.length));

  it("leaves out a folder that is gone or is a file now", () => {
    const r = rig();
    const kept = r.folder("code/app");
    writeFileSync(join(r.home, "notes"), "a file");
    expect(tidied(r, [{ cwd: kept, updatedAt: at(1) }, { cwd: join(r.home, "code/gone"), updatedAt: at(2) }, { cwd: join(r.home, "notes"), updatedAt: at(3) }])).toEqual(["/code/app"]);
  });

  it("offers the folders inside one repository once, as its root, with their uses added up", () => {
    const r = rig();
    const repo = r.folder("code/shop", true);
    const web = r.folder("code/shop/web");
    const api = r.folder("code/shop/api/src");
    const other = r.folder("code/other");
    const folders = startFolders([chat(web, 1), chat(api, 2), chat(other, 3)], { limit: 20, common: [], now: NOW, tidy: r.tidy }).folders;
    expect(folders).toEqual([{ path: repo, lastUsedAt: at(2), group: "used" }, { path: other, lastUsedAt: at(3), group: "used" }]);
  });

  it("never takes the home folder for a repository, and keeps a repository in a repository apart", () => {
    const r = rig();
    mkdirSync(join(r.home, ".git"));
    r.folder("code/outer", true);
    r.folder("code/outer/inner", true);
    const plain = r.folder("code/plain");
    const lib = r.folder("code/outer/inner/lib");
    expect(tidied(r, [{ cwd: plain, updatedAt: at(1) }, { cwd: lib, updatedAt: at(2) }])).toEqual(["/code/outer/inner", "/code/plain"]);
  });

  it("puts the one-offs after the project folders: under a hidden folder, under a temp folder, used once more than 14 days ago", () => {
    const r = rig();
    const project = r.folder("code/project");
    const hidden = r.folder(".cache/run");
    const temp = r.folder("scratch-tmp/job");
    const once = r.folder("code/once");
    const recentOnce = r.folder("code/recent-once");
    const sessions = [
      { cwd: hidden, updatedAt: daysAgo(0) }, { cwd: hidden, updatedAt: daysAgo(0) },
      { cwd: temp, updatedAt: daysAgo(0) }, { cwd: temp, updatedAt: daysAgo(0) },
      { cwd: once, updatedAt: new Date(NOW_MS - ONE_OFF_AFTER_MS - 1).toISOString() },
      { cwd: recentOnce, updatedAt: daysAgo(13) },
      { cwd: project, updatedAt: daysAgo(30) }, { cwd: project, updatedAt: daysAgo(30) },
    ];
    const order = tidied(r, sessions);
    expect(order.slice(0, 2)).toEqual(["/code/project", "/code/recent-once"]);
    expect(order.slice(2).toSorted()).toEqual(["/.cache/run", "/code/once", "/scratch-tmp/job"]);
  });

  it("never looks at a folder under a protected or cloud folder: it stays, gone or not", () => {
    const r = rig();
    const sessions = [{ cwd: join(r.home, "Documents", "gone"), updatedAt: at(1) }, { cwd: join(r.home, "Acme Dropbox", "gone"), updatedAt: at(2) }];
    expect(tidied(r, sessions).toSorted()).toEqual(["/Acme Dropbox/gone", "/Documents/gone"]);
  });

  it("cuts at the limit after the tidy step, and on this computer uses its home and temp folders", () => {
    const r = rig();
    const uses = ["a", "b", "c"].map((name, index) => ({ cwd: r.folder(join("code", name)), updatedAt: at(index) }));
    expect(tidied(r, uses, 2)).toEqual(["/code/c", "/code/b"]);
    const here = tidyHere(NOW_MS);
    expect(here.nowMs).toBe(NOW_MS);
    expect(here.temp).toContain("/tmp");
  });
});
