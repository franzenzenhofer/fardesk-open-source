// The one lookup of an agent's program: the pure core (which folders, in which order; which file wins) with made-up
// homes and PATHs, the file check on real files in a temp folder, and the finder with a login shell that is a stand-in.
// Nothing here looks at the programs installed on the machine running the tests.
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test/support/env.js";
import { FardeskError } from "../core/errors.js";
import { claudePlaces, claudeProgram } from "./claude/program.js";
import { codexPlaces, codexProgram } from "./codex/program.js";
import type { LoginPath } from "./loginPath.js";
import { piPlaces, piProgram } from "./pi/program.js";
import { canRunFile, createProgramFinder, isPinned, lookUp, pickProgram, pinnedPath, searchDirs } from "./program.js";
import type { LookupPlace } from "./program.js";

const HOME = "/Users/dev";
const place = (patch: Partial<LookupPlace> = {}): LookupPlace => ({ home: HOME, platform: "darwin", path: "/usr/bin:/bin", loginPath: null, ...patch });

function executable(dir: string, name: string, mode = 0o755): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, "#!/bin/sh\n");
  chmodSync(path, mode);
  return path;
}

/** The real file check, but only inside `dir`: the programs of the machine running the tests never count. */
const inside = (dir: string) => (path: string): boolean => path.startsWith(`${dir}/`) && canRunFile(path);

/** A login shell that answers `path` (null: none) and counts how often it was asked. */
function loginOf(path: string | null): LoginPath & { asked: () => number } {
  let asked = 0;
  return { cached: () => path, fresh: (): Promise<string | null> => { asked += 1; return Promise.resolve(path); }, asked: () => asked };
}

describe("the folders a bare name is looked for in", () => {
  it("are the daemon's PATH, then the agent's own places, then the login shell's PATH, each once and only absolute ones", () => {
    const dirs = searchDirs(claudeProgram("claude"), place({ path: "/usr/bin::relative:/bin:/usr/bin", loginPath: `${HOME}/.local/bin:/opt/tools/bin` }));
    expect(dirs).toEqual([
      "/usr/bin", "/bin",
      `${HOME}/.local/bin`, `${HOME}/.claude/local`, "/opt/homebrew/bin", "/usr/local/bin", `${HOME}/.npm-global/bin`,
      "/opt/tools/bin",
    ]);
  });

  it("follow each agent's installers, and the platform", () => {
    expect(claudePlaces(HOME, "darwin")).toEqual([`${HOME}/.local/bin`, `${HOME}/.claude/local`, "/opt/homebrew/bin", "/usr/local/bin", `${HOME}/.npm-global/bin`, "/usr/bin"]);
    expect(claudePlaces("/home/dev", "linux")).toEqual(["/home/dev/.local/bin", "/home/dev/.claude/local", "/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin", "/home/dev/.npm-global/bin", "/usr/bin"]);
    expect(codexPlaces(HOME, "darwin")).toEqual([`${HOME}/.local/bin`, "/opt/homebrew/bin", "/usr/local/bin", `${HOME}/.npm-global/bin`, "/usr/bin"]);
    expect(piPlaces(HOME, "darwin")).toEqual([`${HOME}/.local/bin`, `${HOME}/.pi/agent/bin`, `${HOME}/bin`, "/opt/homebrew/bin", "/usr/local/bin", `${HOME}/.npm-global/bin`, "/usr/bin"]);
  });

  it("name the config key each agent is pinned with", () => {
    expect([claudeProgram("x").configKey, codexProgram("x").configKey, piProgram("x").configKey]).toEqual(["claudeBinary", "codex.binary", "agents.pi.binary"]);
  });
});

describe("which program wins", () => {
  it("is the first candidate that can run", () => {
    const runnable = new Set(["/b/claude", "/c/claude"]);
    expect(pickProgram(["/a/claude", "/b/claude", "/c/claude"], (path) => runnable.has(path))).toBe("/b/claude");
    expect(pickProgram(["/a/claude"], () => false)).toBeNull();
  });

  it("is ~/.local/bin/claude where the service's PATH has only the system folders (the native installer, the bug of 2026-12-02)", () => {
    const outcome = lookUp(claudeProgram("claude"), place({ path: "/usr/bin:/bin:/usr/sbin:/sbin" }), (path) => path === `${HOME}/.local/bin/claude`);
    expect(outcome).toEqual({ path: `${HOME}/.local/bin/claude` });
  });

  it("prefers the daemon's PATH over the well-known places, and those over the login shell's PATH", () => {
    const everywhere = (path: string): boolean => path.endsWith("/claude");
    expect(lookUp(claudeProgram("claude"), place({ path: "/first" }), everywhere)).toEqual({ path: "/first/claude" });
    const onlyLogin = (path: string): boolean => path === "/login/claude";
    expect(lookUp(claudeProgram("claude"), place({ loginPath: "/login" }), onlyLogin)).toEqual({ path: "/login/claude" });
  });

  it("is a configured path as it is, never one found elsewhere: the user's choice stays", () => {
    const outcome = lookUp(claudeProgram("/opt/pinned/claude"), place({ path: "/usr/local/bin" }), (path) => path === "/opt/pinned/claude" || path === "/usr/local/bin/claude");
    expect(outcome).toEqual({ path: "/opt/pinned/claude" });
    expect(lookUp(claudeProgram("~/tools/claude"), place(), (path) => path === `${HOME}/tools/claude`)).toEqual({ path: `${HOME}/tools/claude` });
    expect([isPinned("claude"), isPinned("/x/claude"), isPinned("~/claude"), isPinned("bin/claude")]).toEqual([false, true, true, true]);
    expect(pinnedPath("~", HOME)).toBe(HOME);
  });

  it("is an error naming the path and the config key when the configured path is not there, also when the name is on PATH", () => {
    const outcome = lookUp(codexProgram(`${HOME}/bin/codex`), place({ path: "/usr/bin" }), (path) => path === "/usr/bin/codex");
    if (!("error" in outcome)) throw new Error("must not be found");
    expect(outcome.error).toBeInstanceOf(FardeskError);
    expect(outcome.error.code).toBe("unsupported");
    expect(outcome.error.message).toBe("Codex was not found at ~/bin/codex (codex.binary in config.json): the file is not there or cannot be run. Install it there, or change codex.binary.");
  });

  it("is an error naming the agent and every place looked in when a bare name is nowhere, never the SDK's own words", () => {
    const outcome = lookUp(claudeProgram("claude"), place({ path: "/usr/bin", loginPath: "/opt/x" }), () => false);
    if (!("error" in outcome)) throw new Error("must not be found");
    expect(outcome.error.code).toBe("unsupported");
    expect(outcome.error.message).toBe('Claude Code was not found on this computer: looked for "claude" in /usr/bin, ~/.local/bin, ~/.claude/local, /opt/homebrew/bin, /usr/local/bin, ~/.npm-global/bin, /opt/x. Install it, or set claudeBinary in config.json to its full path.');
    expect(outcome.error.message).not.toContain("native binary");
  });
});

describe("a file that can run", () => {
  it("is an executable file, also through a link; not a missing file, a folder or a file without the x bit", () => {
    const dir = makeTempDir("fd-program-");
    const real = executable(join(dir, "versions"), "2.1.0");
    const link = join(dir, "claude");
    symlinkSync(real, link);
    const plain = executable(dir, "plain", 0o644);
    const dangling = join(dir, "dangling");
    symlinkSync(join(dir, "gone"), dangling);
    expect(canRunFile(real)).toBe(true);
    expect(canRunFile(link)).toBe(true);
    expect(canRunFile(plain)).toBe(false);
    expect(canRunFile(dir)).toBe(false);
    expect(canRunFile(dangling)).toBe(false);
    expect(canRunFile(join(dir, "missing"))).toBe(false);
  });

  it("skips a candidate that cannot run and takes the next one", async () => {
    const dir = makeTempDir("fd-program-");
    executable(join(dir, "first"), "codex", 0o644);
    const second = executable(join(dir, "second"), "codex");
    const finder = createProgramFinder({ home: () => dir, path: () => `${join(dir, "first")}:${join(dir, "second")}`, loginPath: loginOf(null), canRun: inside(dir) });
    await expect(finder.find(codexProgram("codex"))).resolves.toBe(second);
  });
});

describe("the finder", () => {
  it("looks again at every call: a program installed while the daemon runs is found at the next start", async () => {
    const home = makeTempDir("fd-program-home-");
    const login = loginOf(null);
    const finder = createProgramFinder({ home: () => home, platform: "darwin", path: () => "/nowhere", loginPath: login, canRun: inside(home) });
    await expect(finder.find(claudeProgram("claude"))).rejects.toMatchObject({ code: "unsupported" });
    expect(finder.missing(claudeProgram("claude"))).toBe("Claude Code was not found on this computer");
    const installed = executable(join(home, ".local", "bin"), "claude");
    await expect(finder.find(claudeProgram("claude"))).resolves.toBe(installed);
    expect(finder.missing(claudeProgram("claude"))).toBeNull();
  });

  it("asks the login shell only when the other places have nothing, and finds a program that only its PATH has", async () => {
    const home = makeTempDir("fd-program-home-");
    const elsewhere = makeTempDir("fd-program-login-");
    const onlyThere = executable(elsewhere, "pi");
    const login = loginOf(elsewhere);
    const finder = createProgramFinder({ home: () => home, path: () => "/nowhere", loginPath: login, canRun: (path) => inside(home)(path) || inside(elsewhere)(path) });
    await expect(finder.find(piProgram("pi"))).resolves.toBe(onlyThere);
    expect(login.asked()).toBe(1);
    const local = executable(join(home, ".local", "bin"), "pi");
    await expect(finder.find(piProgram("pi"))).resolves.toBe(local);
    expect(login.asked()).toBe(1);
  });

  it("never asks the login shell for a configured path, and says why in plain words when it is missing", async () => {
    const login = loginOf("/anywhere");
    const finder = createProgramFinder({ home: () => HOME, path: () => "/usr/bin", loginPath: login, canRun: () => false });
    await expect(finder.find(claudeProgram("/opt/claude"))).rejects.toThrow("Claude Code was not found at /opt/claude (claudeBinary in config.json)");
    expect(finder.missing(claudeProgram("/opt/claude"))).toBe("Claude Code was not found at /opt/claude");
    expect(login.asked()).toBe(0);
  });

  it("reports a program the login shell's last answer has as there, without waiting for the shell", () => {
    const finder = createProgramFinder({ home: () => HOME, path: () => "/usr/bin", loginPath: loginOf("/login"), canRun: (path) => path === "/login/codex" });
    expect(finder.missing(codexProgram("codex"))).toBeNull();
    expect(finder.missing(codexProgram("other"))).toBe("Codex was not found on this computer");
  });
});
