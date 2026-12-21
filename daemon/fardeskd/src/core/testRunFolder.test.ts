// Test runs leave nothing behind (#436): every run has a temp folder of its own that teardown deletes (#439), and the
// real-Claude tests delete the Claude project folders of their test projects (#440).
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { RUN_FOLDER_PREFIX } from "../../test/support/globalSetup.js";
import { encodeCwd, removeProjectFolders } from "../../test/support/owned.js";
import { SANDBOX_ENV } from "./sandbox.js";

const MKDTEMP_SUFFIX = /^[A-Za-z0-9]{6}$/;
// sockaddr_un.sun_path on macOS; the tmux socket tests hung when a path went over it (2026-12-13).
const MACOS_SOCKET_PATH_LIMIT = 104;
// Room for longer socket names than the tests use today.
const SOCKET_HEADROOM = 20;

describe("the run's temp folder", () => {
  it("is what tmpdir() gives every test, a folder of its own that is also the sandbox", () => {
    const run = tmpdir();
    expect(basename(run).startsWith(RUN_FOLDER_PREFIX)).toBe(true);
    expect(basename(run).slice(RUN_FOLDER_PREFIX.length)).toMatch(MKDTEMP_SUFFIX);
    expect(realpathSync(run)).toBe(process.env[SANDBOX_ENV]);
  });

  it("leaves a socket path four folders deep inside it well under the 104-byte limit of macOS", () => {
    const deepest = join(realpathSync(tmpdir()), "fdk-XXXXXX", "tmux-501", "fardesk-test-stale-0");
    expect(deepest.length).toBeLessThan(MACOS_SOCKET_PATH_LIMIT - SOCKET_HEADROOM);
  });

  it("holds the folders the helpers make", () => {
    expect(makeTempDir().startsWith(`${realpathSync(tmpdir())}/`)).toBe(true);
  });
});

describe("removeProjectFolders", () => {
  function claudeHomeWith(names: string[]): string {
    const home = makeTempDir("fd-claude-home-");
    for (const name of names) mkdirSync(join(home, "projects", name, "sub"), { recursive: true });
    return home;
  }

  it("deletes the project folders of a test project and its worktrees, and no other", () => {
    const cwd = makeTempDir("fd-owned-");
    const own = encodeCwd(cwd);
    const other = encodeCwd(makeTempDir("fd-owned-"));
    const home = claudeHomeWith([own, `${own}--claude-worktrees-one`, other]);
    removeProjectFolders(cwd, home);
    expect(existsSync(join(home, "projects", own))).toBe(false);
    expect(existsSync(join(home, "projects", `${own}--claude-worktrees-one`))).toBe(false);
    expect(existsSync(join(home, "projects", other))).toBe(true);
  });

  it("refuses a project outside the temp folder and deletes nothing", () => {
    const real = join(homedir(), "fardesk-not-a-test-project");
    const home = claudeHomeWith([encodeCwd(real)]);
    expect(() => { removeProjectFolders(real, home); }).toThrow("not a test project inside the temp folder");
    expect(existsSync(join(home, "projects", encodeCwd(real)))).toBe(true);
  });

  it("does nothing when the Claude home has no projects folder yet", () => {
    expect(() => { removeProjectFolders(makeTempDir("fd-owned-"), makeTempDir("fd-claude-home-")); }).not.toThrow();
  });
});
