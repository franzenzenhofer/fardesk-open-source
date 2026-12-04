// The one lookup of an agent's program (claude, codex, pi): every place that starts or asks an agent goes through it, and
// what it hands on is an absolute path (to the SDK as pathToClaudeCodeExecutable, to a terminal command, to spawn).
// - A configured path (absolute, "~/...", or with a slash) is used as it is: the user's choice stays. When it is not there
//   or cannot be run, the error says so, with the path and the config key.
// - A bare name is looked up at every start, never once at boot (a program can be installed or moved while the daemon
//   runs): first in the daemon's own PATH, then in the folders that agent's installers use, last in the PATH of the
//   user's login shell (loginPath.ts). A link counts; a file that cannot be run is skipped.
// - Nothing found: a FardeskError that names the agent and every folder looked in.
// The core (which folders, in which order; which one wins) is pure and is tested without this machine's programs.
import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { shortHome } from "../config/workFolder.js";
import { FardeskError } from "../core/errors.js";
import { createLoginPath } from "./loginPath.js";
import type { LoginPath } from "./loginPath.js";

/** One agent's program as the config names it. */
export type ProgramSpec = {
  /** "Claude Code": the agent in plain words, in the error and in the machine's agent list. */
  displayName: string;
  /** "claudeBinary": the key in config.json that pins the program. */
  configKey: string;
  /** The configured value: a path (used as it is) or a bare name (looked up). */
  configured: string;
  /** The folders this agent's installers put the program into, in the order they are tried after the daemon's PATH. */
  places(home: string, platform: NodeJS.Platform): readonly string[];
};

/** Where a bare name is looked for: the home folder, the platform, the daemon's PATH and the login shell's PATH (null: none known). */
export type LookupPlace = { home: string; platform: NodeJS.Platform; path: string; loginPath: string | null };

/** The folders package managers put programs into, after an agent's own: Homebrew, npm's usual global prefixes, the system. */
export function sharedPlaces(home: string, platform: NodeJS.Platform): string[] {
  const brew = platform === "darwin" ? ["/opt/homebrew/bin", "/usr/local/bin"] : ["/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin"];
  return [...brew, join(home, ".npm-global", "bin"), "/usr/bin"];
}

const pathDirs = (path: string): string[] => path.split(delimiter).filter((dir) => dir !== "");

/** True for a value that names a file rather than a command: absolute, under the home folder, or with a folder in it. */
export const isPinned = (configured: string): boolean => configured.startsWith("~") || configured.includes("/");

/** A configured path as a file: "~" and "~/..." are under the home folder, anything else as it is. */
export const pinnedPath = (configured: string, home: string): string =>
  configured === "~" || configured.startsWith("~/") ? join(home, configured.slice(1)) : configured;

/** Pure: the folders a bare name is looked for in, in order, each once; only absolute folders count. */
export function searchDirs(spec: Pick<ProgramSpec, "places">, place: LookupPlace): string[] {
  const dirs = [...pathDirs(place.path), ...spec.places(place.home, place.platform), ...pathDirs(place.loginPath ?? "")];
  return [...new Set(dirs.filter((dir) => isAbsolute(dir)))];
}

/** Pure: the first candidate that can be run; null when none can. */
export function pickProgram(candidates: readonly string[], canRun: (path: string) => boolean): string | null {
  return candidates.find((candidate) => canRun(candidate)) ?? null;
}

/** A file (also through a link) that this user may run. A folder, a missing file or one without the x bit is not one. */
export function canRunFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The plain reason a machine gives for an agent whose program is not there. */
export const notFoundReason = (spec: Pick<ProgramSpec, "displayName">): string => `${spec.displayName} was not found on this computer`;

/** The reason for a pinned program that is not there; paths are shown with the home folder as "~", as the app shows them. */
const pinnedReason = (spec: Pick<ProgramSpec, "displayName">, path: string, home: string): string => `${spec.displayName} was not found at ${shortHome(path, home)}`;

function pinnedError(spec: ProgramSpec, path: string, home: string): FardeskError {
  return new FardeskError("unsupported", `${pinnedReason(spec, path, home)} (${spec.configKey} in config.json): the file is not there or cannot be run. Install it there, or change ${spec.configKey}.`);
}

function notFoundError(spec: ProgramSpec, dirs: readonly string[], home: string): FardeskError {
  const places = dirs.map((dir) => shortHome(dir, home)).join(", ");
  return new FardeskError("unsupported", `${notFoundReason(spec)}: looked for "${spec.configured}" in ${places}. Install it, or set ${spec.configKey} in config.json to its full path.`);
}

export type Outcome = { path: string } | { error: FardeskError };

/** Pure apart from `canRun`: the program for `spec` at `place`, or the error that says why there is none. */
export function lookUp(spec: ProgramSpec, place: LookupPlace, canRun: (path: string) => boolean): Outcome {
  if (isPinned(spec.configured)) {
    const path = pinnedPath(spec.configured, place.home);
    return canRun(path) ? { path } : { error: pinnedError(spec, path, place.home) };
  }
  const dirs = searchDirs(spec, place);
  const path = pickProgram(dirs.map((dir) => join(dir, spec.configured)), canRun);
  return path === null ? { error: notFoundError(spec, dirs, place.home) } : { path };
}

export type ProgramFinder = {
  /** The program, with every step: the login shell is asked (bounded, cached) only when the other places have nothing. */
  find(spec: ProgramSpec): Promise<string>;
  /** Null when the program is there now, else the plain reason. Never waits: the login shell's PATH as it was last asked. */
  missing(spec: ProgramSpec): string | null;
};

export type FinderDeps = {
  home?: () => string;
  platform?: NodeJS.Platform;
  /** The daemon's own PATH, read at each lookup. */
  path?: () => string;
  canRun?: (path: string) => boolean;
  loginPath?: LoginPath;
};

export function createProgramFinder(deps: FinderDeps = {}): ProgramFinder {
  const { home = homedir, platform = process.platform, path = (): string => process.env["PATH"] ?? "", canRun = canRunFile, loginPath = createLoginPath() } = deps;
  const at = (login: string | null): LookupPlace => ({ home: home(), platform, path: path(), loginPath: login });
  const settled = (outcome: Outcome): string => {
    if ("error" in outcome) throw outcome.error;
    return outcome.path;
  };
  // The login shell is only asked when the other places have nothing: a machine whose program is found never runs it.
  const withoutLogin = (spec: ProgramSpec): Outcome => lookUp(spec, at(null), canRun);
  return {
    async find(spec): Promise<string> {
      const first = withoutLogin(spec);
      if ("path" in first || isPinned(spec.configured)) return settled(first);
      return settled(lookUp(spec, at(await loginPath.fresh()), canRun));
    },
    missing(spec): string | null {
      const first = withoutLogin(spec);
      if ("path" in first) return null;
      if (isPinned(spec.configured)) return pinnedReason(spec, pinnedPath(spec.configured, home()), home());
      return "path" in lookUp(spec, at(loginPath.cached()), canRun) ? null : notFoundReason(spec);
    },
  };
}

/** The finder of this daemon: its own PATH, the user's home and login shell. */
export const programs: ProgramFinder = createProgramFinder();
