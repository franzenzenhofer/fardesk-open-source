// #214: a path-like query lists the folders inside the folder it names. Every folder here is made in a temp folder;
// "~" points at a temp home handed to the searcher, so nothing outside it is listed.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { browseFolders, isPathQuery, splitPathQuery } from "./browse.js";
import { createFolderSearcher } from "./search.js";

function makeHome(): string {
  const home = makeTempDir("fd-browse-");
  for (const folder of ["dev/fardesk", "dev/far-web", "dev/Farm", "dev/other", "dev/.far-hidden", "dev/fardesk/apps", "code"]) {
    mkdirSync(join(home, folder), { recursive: true });
  }
  writeFileSync(join(home, "dev", "far-file.txt"), "not a folder");
  return home;
}

const searcher = (home: string, recent: string[] = []): ReturnType<typeof createFolderSearcher> =>
  createFolderSearcher({ roots: [], now: () => 0, home: () => home, recent: () => ({ folders: recent.map((path) => ({ path, lastUsedAt: "2026-11-30T10:00:00.000Z" })) }) });

const names = (home: string, query: string, limit = 20): string[] =>
  searcher(home).search(query, limit).folders.map((folder) => folder.path.slice(home.length));

describe("a path-like query", () => {
  it("is one that starts with / or ~, and is split at its last slash", () => {
    expect([isPathQuery("/srv"), isPathQuery("~/dev"), isPathQuery("~"), isPathQuery("dev"), isPathQuery("a/b")]).toEqual([true, true, true, false, false]);
    expect(splitPathQuery("~/dev/far", "/srv/work")).toEqual({ folder: "/srv/work/dev", prefix: "far" });
    expect(splitPathQuery("~/dev/", "/srv/work")).toEqual({ folder: "/srv/work/dev", prefix: "" });
    expect(splitPathQuery("~", "/srv/work")).toEqual({ folder: "/srv/work", prefix: "" });
    expect(splitPathQuery("/srv/work/../code/x", "/h")).toEqual({ folder: "/srv/code", prefix: "x" });
    expect(splitPathQuery("~someone/dev", "/srv/work")).toBeNull();
  });

  it("lists the folders in the named folder whose names start with the rest, any case, sorted by name, one level only", () => {
    const home = makeHome();
    expect(names(home, "~/dev/far")).toEqual(["/dev/far-web", "/dev/fardesk", "/dev/Farm"]);
    expect(names(home, "~/dev/FAR")).toEqual(["/dev/far-web", "/dev/fardesk", "/dev/Farm"]);
    expect(names(home, "~/dev/")).toEqual(["/dev/far-web", "/dev/fardesk", "/dev/Farm", "/dev/other"]);
    expect(names(home, "~")).toEqual(["/code", "/dev"]);
    expect(names(home, `${home}/dev/fardesk/`)).toEqual(["/dev/fardesk/apps"]);
  });

  it("marks the used folders, and cuts at the limit", () => {
    const home = makeHome();
    const found = searcher(home, [join(home, "dev", "Farm")]).search("~/dev/f", 2).folders;
    expect(found).toEqual([{ path: join(home, "dev", "far-web"), recent: false }, { path: join(home, "dev", "fardesk"), recent: false }]);
    expect(searcher(home, [join(home, "dev", "Farm")]).search("~/dev/Fa", 5).folders.at(-1)).toEqual({ path: join(home, "dev", "Farm"), recent: true });
  });

  it("lists a hidden folder only when the typed rest starts with a dot", () => {
    const home = makeHome();
    expect(names(home, "~/dev/")).not.toContain("/dev/.far-hidden");
    expect(names(home, "~/dev/.")).toEqual(["/dev/.far-hidden"]);
  });

  it("never opens or lists a protected, cloud or dependency folder", () => {
    const home = makeTempDir("fd-browse-");
    for (const folder of ["Documents/inside", "Desktop/inside", "Acme Dropbox/inside", "Google Drive/inside", "node_modules/inside", "Library/inside", "Volumes/inside", "projects/inside"]) {
      mkdirSync(join(home, folder), { recursive: true });
    }
    expect(names(home, "~/")).toEqual(["/projects"]);
    for (const query of ["~/Documents/", "~/Desktop/i", "~/Acme Dropbox/", "~/Google Drive/", "~/node_modules/", "~/Library/", "~/Volumes/"]) {
      expect(names(home, query)).toEqual([]);
    }
  });

  it("lists nothing for a folder that is not there, a file, or a home of another user", () => {
    const home = makeHome();
    expect(names(home, "~/gone/far")).toEqual([]);
    expect(names(home, "~/dev/far-file.txt/")).toEqual([]);
    expect(names(home, "~else/")).toEqual([]);
  });

  it("stops reading a folder at the entry bound and at the deadline", () => {
    const home = makeTempDir("fd-browse-");
    for (const name of ["one", "two", "three"]) mkdirSync(join(home, name));
    expect(browseFolders(`${home}/`, 10, home, { maxEntries: 2 })).toHaveLength(2);
    let now = 0;
    // the deadline is set at the first look at the clock; each entry then moves the clock one whole deadline on
    const slow = (): number => {
      now += 50;
      return now;
    };
    expect(browseFolders(`${home}/`, 10, home, { deadlineMs: 50, clock: slow })).toHaveLength(1);
    expect(browseFolders(`${home}/`, 10, home)).toHaveLength(3);
  });
});
