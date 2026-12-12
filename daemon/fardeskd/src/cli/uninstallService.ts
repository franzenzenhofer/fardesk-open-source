// The service step of `fardeskd uninstall`: which service runs the daemon (found on disk) and the small interface that
// stops it (launchd on macOS, the systemd user unit on Linux). Tests stand in for the interface; nothing here is called
// against the real service manager under test.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { RunCommand } from "../config/bind.js";
import { FardeskError } from "../core/errors.js";
import type { Target } from "./uninstallPaths.js";

/** The program folder of an install (scripts/setup.sh, deploy/deploy.sh), relative to the home folder. */
export const PROGRAM_DIR = ".local/share/fardeskd";
const LAUNCH_AGENTS = "Library/LaunchAgents";
const LAUNCHD_SUFFIX = ".fardeskd.plist";
const SYSTEMD_DIR = ".config/systemd/user";
export const SYSTEMD_UNIT = "fardeskd.service";
const WANTS_DIR = "default.target.wants";
/** What the installer keeps next to the plist: the one before the last install, and a render that did not go live. */
const PLIST_EXTRAS = [".previous", ".new"];
const STOP_POLLS = 20;
const STOP_POLL_MS = 500;
const MAX_ANCESTORS = 64;

export type ServiceUnit = {
  manager: "launchd" | "systemd";
  /** The launchd label or the systemd unit name. */
  name: string;
  /** The unit file and what belongs to it, each checked like any other removal. */
  files: Target[];
};

export type ServiceControl = {
  /** The process id of the daemon this unit runs now; null when it does not run. */
  pid(unit: ServiceUnit): Promise<number | null>;
  /** Stops the daemon and unloads (launchd) or disables (systemd) the unit; throws when it still runs. */
  stop(unit: ServiceUnit): Promise<void>;
  /** After the unit files are gone: the service manager forgets the unit. */
  forget(unit: ServiceUnit): Promise<void>;
  /** This process and its parents, up to the first process. */
  ancestors(): Promise<number[]>;
};

function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function listNames(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

/** A unit file is ours only when it starts the program in the program folder of this home. */
const runsProgram = (home: string, file: string): boolean => readText(file).includes(`${join(home, PROGRAM_DIR)}/`);

function launchdUnits(home: string): ServiceUnit[] {
  const folder = join(home, LAUNCH_AGENTS);
  return listNames(folder)
    .filter((name) => name.endsWith(LAUNCHD_SUFFIX) && runsProgram(home, join(folder, name)))
    .map((name) => ({
      manager: "launchd",
      name: name.slice(0, -".plist".length),
      files: [name, ...PLIST_EXTRAS.map((extra) => `${name}${extra}`)].map((file) => ({ path: join(folder, file), kind: "file", name: file })),
    }));
}

function systemdUnits(home: string): ServiceUnit[] {
  const folder = join(home, SYSTEMD_DIR);
  const file = join(folder, SYSTEMD_UNIT);
  if (!runsProgram(home, file)) return [];
  const link: Target = { path: join(folder, WANTS_DIR, SYSTEMD_UNIT), kind: "link", name: SYSTEMD_UNIT, linksTo: file };
  return [{ manager: "systemd", name: SYSTEMD_UNIT, files: [{ path: file, kind: "file", name: SYSTEMD_UNIT }, link] }];
}

/** The services of this home that run the installed daemon. */
export function findServices(home: string, platform: NodeJS.Platform): ServiceUnit[] {
  if (platform === "darwin") return launchdUnits(home);
  if (platform === "linux") return systemdUnits(home);
  return [];
}

export type RealServiceDeps = { run: RunCommand; uid: number; pid: number; sleep(ms: number): Promise<void> };

async function answer(run: RunCommand, command: string, args: string[]): Promise<string | null> {
  try {
    return await run(command, args);
  } catch {
    return null;
  }
}

const positivePid = (text: string | null | undefined): number | null => {
  const pid = Number.parseInt(text ?? "", 10);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
};

const LIVE_STATES = ["active", "activating", "deactivating", "reloading"];
/** What launchctl print writes (exit 113) for a label that is not loaded; every other failure says nothing about the agent. */
const LAUNCHD_GONE = "Could not find service";

/**
 * launchctl print of the agent; null only when launchd says the label is not loaded. A timeout, an unreachable domain or
 * a refused call throws: taken for "stopped", it let the uninstall remove the program under a running daemon (DSC-9).
 */
async function launchdPrint(deps: RealServiceDeps, unit: ServiceUnit): Promise<string | null> {
  try {
    return await deps.run("launchctl", ["print", `gui/${deps.uid}/${unit.name}`]);
  } catch (error) {
    if ((error as Error).message.includes(LAUNCHD_GONE)) return null;
    throw new FardeskError("internal", `launchctl cannot say whether ${unit.name} runs: ${(error as Error).message}`);
  }
}

/**
 * One property of the systemd unit. systemctl show answers a unit that is not loaded with exit 0 ("inactive", MainPID 0),
 * so every failure (no user bus, a timeout, a refused call) says nothing about the unit and throws, like launchdPrint (DSC-9).
 */
async function systemdShow(deps: RealServiceDeps, unit: ServiceUnit, property: string): Promise<string> {
  try {
    return (await deps.run("systemctl", ["--user", "show", `--property=${property}`, "--value", unit.name])).trim();
  } catch (error) {
    throw new FardeskError("internal", `systemctl cannot say whether ${unit.name} runs: ${(error as Error).message}`);
  }
}

/** What launchctl or systemctl says about one unit: its process id and whether it is stopped. */
function unitQueries(deps: RealServiceDeps): { pid: (unit: ServiceUnit) => Promise<number | null>; stopped: (unit: ServiceUnit) => Promise<boolean> } {
  return {
    pid: async (unit) =>
      unit.manager === "launchd" ? positivePid(/^\s*pid = (\d+)/m.exec((await launchdPrint(deps, unit)) ?? "")?.[1]) : positivePid(await systemdShow(deps, unit, "MainPID")),
    stopped: async (unit) => (unit.manager === "launchd" ? (await launchdPrint(deps, unit)) === null : !LIVE_STATES.includes(await systemdShow(deps, unit, "ActiveState"))),
  };
}

/** The parents of `pid`, nearest first, read with `ps`, until the first process. */
async function ancestorsOf(run: RunCommand, pid: number): Promise<number[]> {
  const chain = [pid];
  for (let step = 0; step < MAX_ANCESTORS; step += 1) {
    const parent = positivePid((await answer(run, "ps", ["-o", "ppid=", "-p", String(chain[chain.length - 1])]))?.trim());
    if (parent === null || parent === 1 || chain.includes(parent)) break;
    chain.push(parent);
  }
  return chain;
}

/** launchctl and systemctl, through the deadline-bound command runner. */
export function createServiceControl(deps: RealServiceDeps): ServiceControl {
  const { run } = deps;
  const { pid, stopped } = unitQueries(deps);
  return {
    pid,
    async stop(unit): Promise<void> {
      if (unit.manager === "launchd") await answer(run, "launchctl", ["bootout", `gui/${deps.uid}/${unit.name}`]);
      else await answer(run, "systemctl", ["--user", "disable", "--now", unit.name]);
      for (let poll = 0; poll < STOP_POLLS; poll += 1) {
        if (await stopped(unit)) return;
        await deps.sleep(STOP_POLL_MS);
      }
      throw new FardeskError("internal", `${unit.name} still runs after the stop`);
    },
    async forget(unit): Promise<void> {
      if (unit.manager === "launchd") return;
      await answer(run, "systemctl", ["--user", "daemon-reload"]);
      await answer(run, "systemctl", ["--user", "reset-failed", unit.name]);
    },
    ancestors: async () => ancestorsOf(run, deps.pid),
  };
}
