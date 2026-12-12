import { chmodSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../../test/support/env.js";
import { hookEntriesOf, hookStateOf, repairHooks } from "./state.js";

const CONFIG = { stateDir: "/tmp/fd-state", permissionTimeoutSeconds: 120 };
const FIXED_TIME = new Date("2026-11-20T10:00:00.000Z");
const LATER_TIME = new Date("2026-11-20T10:00:05.000Z");

const installedSettings = (): string => JSON.stringify({ hooks: hookEntriesOf(CONFIG) });
const emptySettings = (): string => JSON.stringify({ hooks: {} }).padEnd(installedSettings().length);

function write(path: string, content: string, time: Date): void {
  writeFileSync(path, content);
  utimesSync(path, time, time);
}

/** A settings file with our hooks, already read once (so its answer is known to the cache). */
function installedFile(): string {
  const path = join(makeTempDir(), "settings.json");
  write(path, installedSettings(), FIXED_TIME);
  expect(hookStateOf(path, CONFIG)).toBe("installed");
  return path;
}

describe("hookStateOf", () => {
  it("reads the settings file once while its time, size and inode stay the same", () => {
    const path = installedFile();
    // Same size and same time on purpose: only a cache can still answer "installed" now.
    write(path, emptySettings(), FIXED_TIME);
    expect(hookStateOf(path, CONFIG)).toBe("installed");
  });

  it("reads the file again when its modification time changes", () => {
    const path = installedFile();
    write(path, emptySettings(), LATER_TIME);
    expect(hookStateOf(path, CONFIG)).toBe("not installed");
  });

  it("answers a missing file without caching it", () => {
    const path = join(makeTempDir(), "settings.json");
    expect(hookStateOf(path, CONFIG)).toBe("no settings file");
    writeFileSync(path, installedSettings());
    expect(hookStateOf(path, CONFIG)).toBe("installed");
  });
});

describe("stale hooks (L4)", () => {
  const OLD_CONFIG = { stateDir: "/tmp/fd-old-state", permissionTimeoutSeconds: 120 };

  it("calls hooks that point at another state folder stale, not installed", () => {
    const path = join(makeTempDir(), "settings.json");
    writeFileSync(path, JSON.stringify({ hooks: hookEntriesOf(OLD_CONFIG) }));
    expect(hookStateOf(path, OLD_CONFIG)).toBe("installed");
    expect(hookStateOf(path, CONFIG)).toBe("stale");
  });

  it("repairs a stale file so that it reads installed again", () => {
    const home = makeTempDir();
    const path = join(home, "settings.json");
    writeFileSync(path, JSON.stringify({ hooks: hookEntriesOf(OLD_CONFIG) }));
    const homes = [{ name: "main", path: home }];
    const stateDir = makeTempDir();
    const config = { stateDir, permissionTimeoutSeconds: 120, claudeHomes: homes };
    expect(repairHooks(config, FIXED_TIME)).toEqual([]);
    expect(hookStateOf(path, config)).toBe("installed");
    expect(readFileSync(path, "utf8")).not.toContain("fd-old-state");
  });
});

/** The error `work` throws, or null. */
function thrown(work: () => unknown): Error | null {
  try {
    work();
    return null;
  } catch (error) {
    return error as Error;
  }
}

describe("repairHooks over several homes (#316)", () => {
  const READ_ONLY = 0o555;
  const WRITABLE = 0o755;

  it("repairs every home it can and names the one it could not in one error", () => {
    const locked = makeTempDir();
    const open = makeTempDir();
    writeFileSync(join(locked, "settings.json"), "{}");
    chmodSync(locked, READ_ONLY);
    const config = { stateDir: makeTempDir(), permissionTimeoutSeconds: 120, claudeHomes: [{ name: "locked", path: locked }, { name: "open", path: open }] };
    try {
      const failure = thrown(() => repairHooks(config, FIXED_TIME));
      expect(hookStateOf(join(open, "settings.json"), config)).toBe("installed");
      expect(failure?.message).toContain(`locked (${locked}`);
      expect(failure?.message).not.toContain("open (");
    } finally {
      chmodSync(locked, WRITABLE);
    }
  });
});
