// Test runs leave nothing behind (#436): every run has a temp folder of its own that teardown deletes (#439), and the
// real-Claude tests delete the Claude project folders of their test projects (#440) and the plans of their chats (#581).
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { encodeCwd, removeProjectFolders, removeProjectFoldersOfRun, RUN_FOLDER_PREFIX } from "../../test/support/projectFolders.js";
import { writeWrapper } from "../../test/support/terminals.js";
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

  it("has a tmux folder of its own for every test file, so no test daemon sees the terminals of another test", () => {
    const own = process.env["TMUX_TMPDIR"] ?? "";
    expect(dirname(own)).toBe(realpathSync(tmpdir()));
    const { socket } = writeWrapper();
    expect(socket.startsWith(`${own}/`)).toBe(true);
    expect(socket.length).toBeLessThan(MACOS_SOCKET_PATH_LIMIT - SOCKET_HEADROOM);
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

  it("deletes the plan files of the test project's own chats, and no other plan (#581)", () => {
    const cwd = makeTempDir("fd-owned-");
    const home = claudeHomeWith([encodeCwd(cwd)]);
    const [own, other] = [randomUUID(), randomUUID()];
    writeFileSync(join(home, "projects", encodeCwd(cwd), `${own}.jsonl`), "{}\n");
    mkdirSync(join(home, "plans"));
    const kept = [`make-a-plan-calm-river-of-${other}.md`, "older-plan-without-a-chat.md"];
    for (const name of [`make-a-plan-green-kettle-of-${own}.md`, ...kept]) writeFileSync(join(home, "plans", name), "# Plan\n");
    removeProjectFolders(cwd, home);
    expect(readdirSync(join(home, "plans")).sort()).toEqual([...kept].sort());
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

describe("removeProjectFoldersOfRun", () => {
  it("deletes what this run's test projects left, and nothing of another run or of a person", () => {
    const home = makeTempDir("fd-claude-home-");
    const kept = ["-Users-somebody-dev-project", "-private-tmp-fdv-Other1-fds-one-coordinator"];
    for (const name of [encodeCwd(makeTempDir("fd-owned-")), ...kept]) mkdirSync(join(home, "projects", name), { recursive: true });
    removeProjectFoldersOfRun(home);
    expect(readdirSync(join(home, "projects")).sort()).toEqual([...kept].sort());
  });

  it.each(["", "/", "/private/tmp", homedir()])("refuses %j, which is no run's folder", (folder) => {
    expect(() => { removeProjectFoldersOfRun(makeTempDir("fd-claude-home-"), folder); }).toThrow("not the temp folder of a test run");
  });
});
