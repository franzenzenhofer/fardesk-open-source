import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test/support/env.js";
import { createPiHome } from "../../../test/support/piHome.js";
import { listSessionFiles } from "./files.js";

const ignore = (): void => undefined;

describe("pi session files", () => {
  it("lists the newest files of every working folder, newest first, and only .jsonl files", () => {
    const home = createPiHome();
    home.addSession({ id: "old", lines: ["{}"], ageMs: 5000 });
    home.addSession({ id: "new", lines: ["{}"], folder: "--other--", ageMs: 1000 });
    writeFileSync(join(home.sessionsDir, "--other--", "notes.txt"), "x");
    const pi = { name: "pi", sessionsDir: home.sessionsDir };
    expect(listSessionFiles(pi, 10, ignore).map((file) => file.path.split("_").pop())).toEqual(["new.jsonl", "old.jsonl"]);
    expect(listSessionFiles(pi, 1, ignore)).toHaveLength(1);
    expect(listSessionFiles(pi, 1, ignore)[0]).toMatchObject({ home: pi, size: 3 });
  });

  it("lists a file directly in the sessions folder (pi started with --session-dir writes there) but not other root files", () => {
    const home = createPiHome();
    home.addSession({ id: "nested", lines: ["{}"], ageMs: 5000 });
    writeFileSync(join(home.sessionsDir, "2026-11-25T22-00-38-092Z_flat.jsonl"), "x");
    writeFileSync(join(home.sessionsDir, "notes.txt"), "x");
    const pi = { name: "pi", sessionsDir: home.sessionsDir };
    expect(listSessionFiles(pi, 10, ignore).map((file) => file.path.split("_").pop()).toSorted()).toEqual(["flat.jsonl", "nested.jsonl"]);
  });

  it("lists nothing for a home that does not exist or is not a folder", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "file"), "x");
    expect(listSessionFiles({ name: "pi", sessionsDir: join(dir, "missing") }, 5, ignore)).toEqual([]);
    expect(listSessionFiles({ name: "pi", sessionsDir: join(dir, "file") }, 5, ignore)).toEqual([]);
  });

  it("skips a file that vanished between listing and looking at it", () => {
    const home = createPiHome();
    const folder = join(home.sessionsDir, "--w--");
    mkdirSync(folder, { recursive: true });
    symlinkSync(join(folder, "nowhere"), join(folder, "gone.jsonl"));
    const skipped: string[] = [];
    expect(listSessionFiles({ name: "pi", sessionsDir: home.sessionsDir }, 5, (path) => skipped.push(path))).toEqual([]);
    expect(skipped).toEqual([]);
  });

  it("skips an unreadable folder on its own, reports it, and still lists the other folders", () => {
    const home = createPiHome();
    home.addSession({ id: "locked", lines: ["{}"], folder: "--locked--" });
    home.addSession({ id: "fine", lines: ["{}"], folder: "--fine--" });
    const locked = join(home.sessionsDir, "--locked--");
    const skipped: string[] = [];
    chmodSync(locked, 0o000);
    try {
      const files = listSessionFiles({ name: "pi", sessionsDir: home.sessionsDir }, 5, (path) => skipped.push(path));
      expect(files.map((file) => file.path.split("_").pop())).toEqual(["fine.jsonl"]);
      expect(skipped).toEqual([locked]);
    } finally {
      chmodSync(locked, 0o755);
    }
  });
});
