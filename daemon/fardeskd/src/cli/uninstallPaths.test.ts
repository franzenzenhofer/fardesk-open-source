import { existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { checkTarget, readTextIfPresent, realInside, removeTarget } from "./uninstallPaths.js";
import type { Target } from "./uninstallPaths.js";

/** A temporary home folder with `.local/share` in it, and a folder outside it that must never be touched. */
function homes(): { home: string; share: string; outside: string } {
  const home = makeTempDir("fdun-home-");
  const share = join(home, ".local", "share");
  mkdirSync(share, { recursive: true });
  const outside = makeTempDir("fdun-outside-");
  writeFileSync(join(outside, "keep.txt"), "keep");
  return { home, share, outside };
}

const program = (share: string): Target => ({ path: join(share, "fardeskd"), kind: "folder", name: "fardeskd" });

describe("uninstall path checks", () => {
  it("removes a real folder with everything in it, and a symlink inside it is removed, not followed", () => {
    const { home, share, outside } = homes();
    mkdirSync(join(share, "fardeskd", "dist"), { recursive: true });
    symlinkSync(outside, join(share, "fardeskd", "dist", "out"));
    expect(checkTarget(home, program(share))).toEqual({ state: "present" });
    expect(removeTarget(home, program(share))).toBe("removed");
    expect(existsSync(join(share, "fardeskd"))).toBe(false);
    expect(existsSync(join(outside, "keep.txt"))).toBe(true);
  });

  it("says a missing path is already gone, also when its parent folder is missing", () => {
    const { home, share } = homes();
    expect(checkTarget(home, program(share))).toEqual({ state: "missing" });
    expect(removeTarget(home, program(share))).toBe("already gone");
    expect(checkTarget(home, { path: join(home, "no", "such", "fardeskd"), kind: "folder", name: "fardeskd" })).toEqual({ state: "missing" });
  });

  it("refuses a folder that is a symbolic link pointing out of the home folder, and leaves its target alone", () => {
    const { home, share, outside } = homes();
    symlinkSync(outside, join(share, "fardeskd"));
    expect(checkTarget(home, program(share))).toEqual({ state: "refused", why: "a symbolic link (not followed)" });
    expect(() => removeTarget(home, program(share))).toThrow(/was not removed: a symbolic link/);
    expect(existsSync(join(outside, "keep.txt"))).toBe(true);
  });

  it("refuses a path whose parent folder is a symbolic link out of the home folder", () => {
    const { home, outside } = homes();
    mkdirSync(join(outside, "share", "fardeskd"), { recursive: true });
    mkdirSync(join(home, ".other"));
    symlinkSync(join(outside, "share"), join(home, ".other", "share"));
    const target: Target = { path: join(home, ".other", "share", "fardeskd"), kind: "folder", name: "fardeskd" };
    expect(checkTarget(home, target)).toEqual({ state: "refused", why: "a folder on its way is a symbolic link out of the home folder" });
    expect(existsSync(join(outside, "share", "fardeskd"))).toBe(true);
  });

  it("refuses a folder whose name is not the expected one, a path outside the home folder and a path that is not plain", () => {
    const { home, share, outside } = homes();
    mkdirSync(join(share, "fardeskd-old"));
    expect(checkTarget(home, { path: join(share, "fardeskd-old"), kind: "folder", name: "fardeskd" })).toEqual({ state: "refused", why: "its name is not fardeskd" });
    mkdirSync(join(outside, "fardeskd"));
    expect(checkTarget(home, { path: join(outside, "fardeskd"), kind: "folder", name: "fardeskd" })).toEqual({ state: "refused", why: "not inside the home folder" });
    expect(checkTarget(home, { path: `${share}/../share/fardeskd`, kind: "folder", name: "fardeskd" }).state).toBe("refused");
    expect(checkTarget(home, { path: "fardeskd", kind: "folder", name: "fardeskd" }).state).toBe("refused");
    expect(existsSync(join(outside, "fardeskd"))).toBe(true);
  });

  it("refuses a file where a folder is expected and a folder where a file is expected", () => {
    const { home, share } = homes();
    writeFileSync(join(share, "fardeskd"), "a file");
    expect(checkTarget(home, program(share))).toEqual({ state: "refused", why: "not a folder" });
    mkdirSync(join(share, "unit.service"));
    expect(checkTarget(home, { path: join(share, "unit.service"), kind: "file", name: "unit.service" })).toEqual({ state: "refused", why: "not a plain file" });
  });

  it("removes a service link only when it is a symlink to the expected unit file", () => {
    const { home, share } = homes();
    const unit = join(share, "fardeskd.service");
    writeFileSync(unit, "[Unit]");
    const wants = join(share, "wants");
    mkdirSync(wants);
    const link: Target = { path: join(wants, "fardeskd.service"), kind: "link", name: "fardeskd.service", linksTo: unit };
    symlinkSync(join(share, "other.service"), link.path);
    expect(checkTarget(home, link)).toEqual({ state: "refused", why: "it points somewhere else" });
    expect(checkTarget(home, { ...link, linksTo: join(share, "other.service") })).toEqual({ state: "present" });
    expect(removeTarget(home, { ...link, linksTo: join(share, "other.service") })).toBe("removed");
    writeFileSync(link.path, "not a link");
    expect(checkTarget(home, link)).toEqual({ state: "refused", why: "not a symbolic link" });
    expect(removeTarget(home, { path: link.path, kind: "file", name: "fardeskd.service" })).toBe("removed");
    expect(existsSync(unit)).toBe(true);
  });

  it("tells whether the file a path names lies inside the home folder", () => {
    const { home, share, outside } = homes();
    writeFileSync(join(share, "settings.json"), "{}");
    symlinkSync(join(outside, "keep.txt"), join(share, "linked.json"));
    expect(realInside(home, join(share, "settings.json"))).toBe(true);
    expect(realInside(home, join(share, "linked.json"))).toBe(false);
    expect(realInside(home, join(share, "missing.json"))).toBe(false);
  });
});

describe("readTextIfPresent", () => {
  it("reads a file, gives empty text only for a missing one, and throws on any other failure", () => {
    const folder = makeTempDir("fdun-read-");
    writeFileSync(join(folder, "unit.plist"), "runs fardeskd");
    expect(readTextIfPresent(join(folder, "unit.plist"))).toBe("runs fardeskd");
    expect(readTextIfPresent(join(folder, "missing.plist"))).toBe("");
    expect(readTextIfPresent(join(folder, "unit.plist", "below-a-file"))).toBe("");
    mkdirSync(join(folder, "a-folder.plist"));
    expect(() => readTextIfPresent(join(folder, "a-folder.plist"))).toThrow(/EISDIR/);
  });
});
