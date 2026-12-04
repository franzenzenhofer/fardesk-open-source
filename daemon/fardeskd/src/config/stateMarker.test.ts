import { mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { hasStateMarker, markStateDir, STATE_MARKER_FILE } from "./stateMarker.js";

describe("the marker that says a state folder is Fardesk's own", () => {
  it("is written into a new, private state folder, once; a second call keeps the first file", () => {
    const stateDir = join(makeTempDir("fdsm-"), "deep", "fardesk");
    markStateDir(stateDir);
    const marker = join(stateDir, STATE_MARKER_FILE);
    expect(statSync(stateDir).mode & 0o777).toBe(0o700);
    expect(statSync(marker).mode & 0o777).toBe(0o600);
    expect(readFileSync(marker, "utf8")).toContain("fardeskd uninstall --purge");
    writeFileSync(marker, "written before");
    markStateDir(stateDir);
    expect(readFileSync(marker, "utf8")).toBe("written before");
    expect(hasStateMarker(stateDir)).toBe(true);
  });

  it("is missing in any other folder, and a symbolic link with its name does not count", () => {
    const folder = makeTempDir("fdsm-other-");
    expect(hasStateMarker(folder)).toBe(false);
    expect(hasStateMarker(join(folder, "missing"))).toBe(false);
    const elsewhere = makeTempDir("fdsm-elsewhere-");
    writeFileSync(join(elsewhere, "file"), "x");
    symlinkSync(join(elsewhere, "file"), join(folder, STATE_MARKER_FILE));
    expect(hasStateMarker(folder)).toBe(false);
    const withFolder = makeTempDir("fdsm-folder-");
    mkdirSync(join(withFolder, STATE_MARKER_FILE));
    expect(hasStateMarker(withFolder)).toBe(false);
  });
});
