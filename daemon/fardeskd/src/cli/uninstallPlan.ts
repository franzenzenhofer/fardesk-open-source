// The plan of `fardeskd uninstall`: everything an install put on this computer, each found (or not) at its expected
// path, in the order it is undone: the agents' settings, the service, the program; then what is kept unless --purge
// or a second yes: the config and the state (pairing). Building the plan changes nothing.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AGENT_ADAPTERS } from "../agents/registry.js";
import type { Config } from "../config/config.js";
import { hasStateMarker, STATE_MARKER_FILE } from "../config/stateMarker.js";
import type { UninstallItem, UninstallScope } from "./types.js";
import { checkTarget, removeTarget } from "./uninstallPaths.js";
import type { Target } from "./uninstallPaths.js";
import { findServices, PROGRAM_DIR } from "./uninstallService.js";
import type { ServiceControl, ServiceUnit } from "./uninstallService.js";

const STATE_DIR = ".local/state/fardesk";
const CONFIG_DIR = ".config/fardesk";
const NODE_DIR = ".local/share/fardeskd-node";
const LAUNCHER = ".local/bin/fardeskd";
const CHECKOUT_POINTER = "checkout";
const STATE_TEXT = "state folder (paired devices, push keys, logs, audit)";

export type PlanInput = { home: string; platform: NodeJS.Platform; configPath: string; config: Config | null; control: ServiceControl; now: () => Date };

export type UninstallPlan = {
  items: UninstallItem[];
  /** The config folder, the state folder and the default log folder: kept by default, removed with --purge (a step is set only when the folder is there and may be removed). */
  kept: UninstallItem[];
  /** What stays on the computer, one line each. */
  stays: string[];
  /** The service whose daemon runs this very command (a session it started): stopping it would end this command. */
  insideDaemon: string | null;
};

/** A path the uninstall may remove, as a plan line: present (with its step), already gone, or left alone with the reason. */
function targetItem(home: string, target: Target, what: string): UninstallItem {
  const state = checkTarget(home, target);
  if (state.state === "missing") return { verb: "gone", text: `${what}: no ${target.path}` };
  if (state.state === "refused") return { verb: "left alone", text: `${what} ${target.path}: ${state.why}` };
  return { verb: "remove", text: `${what} ${target.path}`, path: target.path, run: () => removeTarget(home, target) };
}

const folder = (path: string, name: string): Target => ({ path, kind: "folder", name });

function readOrEmpty(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

const describeUnit = (unit: ServiceUnit, pid: number | null): string =>
  `${unit.manager === "launchd" ? "launchd agent" : "systemd user unit"} ${unit.name} (${pid === null ? "not running" : `running, process ${pid}`})`;

/** Stop, then the unit file (after which the service manager forgets the unit), then what lies next to it. */
function unitItems(input: PlanInput, unit: ServiceUnit, pid: number | null): UninstallItem[] {
  const { home, control } = input;
  const [main, ...extras] = unit.files;
  const stop = async (): Promise<string> => {
    await control.stop(unit);
    return "stopped";
  };
  const items: UninstallItem[] = [{ verb: "stop", text: `service: ${describeUnit(unit, pid)}`, run: stop }];
  if (main !== undefined) {
    const item = targetItem(home, main, "service file");
    const removeAndForget = async (): Promise<string> => {
      const done = removeTarget(home, main);
      await control.forget(unit);
      return done;
    };
    items.push(item.run === undefined ? item : { ...item, run: removeAndForget });
  }
  return [...items, ...extras.filter((extra) => checkTarget(home, extra).state !== "missing").map((extra) => targetItem(home, extra, "service file"))];
}

function launcherItem(home: string): UninstallItem {
  const path = join(home, LAUNCHER);
  const item = targetItem(home, { path, kind: "file", name: "fardeskd" }, "command");
  if (item.run !== undefined && !readOrEmpty(path).includes(`${join(home, PROGRAM_DIR)}/dist/main.js`)) return { verb: "left alone", text: `command ${path}: it does not start the Fardesk program` };
  return item;
}

/** Kept unless --purge: the config, the state (pairing) and, when the state lives elsewhere, the logs the installer writes to the default state folder. */
function keptItems(home: string, stateDir: string): UninstallItem[] {
  const defaultState = join(home, STATE_DIR);
  const logs = stateDir === defaultState || checkTarget(home, folder(defaultState, "fardesk")).state === "missing" ? [] : [targetItem(home, folder(defaultState, "fardesk"), "install logs")];
  return [
    targetItem(home, folder(join(home, CONFIG_DIR), "fardesk"), "config folder (master token and keys)"),
    stateItem(stateDir, defaultState, targetItem(home, folder(stateDir, "fardesk"), STATE_TEXT)),
    ...logs,
  ];
}

/** Off the default path, a state folder is Fardesk's only with the daemon's marker in it: a stateDir alone never names a folder to remove (N-8). */
function stateItem(stateDir: string, defaultState: string, item: UninstallItem): UninstallItem {
  if (item.run === undefined || stateDir === defaultState || hasStateMarker(stateDir)) return item;
  return { verb: "left alone", text: `${STATE_TEXT} ${stateDir}: it is not the default state folder and has no ${STATE_MARKER_FILE} marker of the Fardesk daemon, so it may not be Fardesk's; remove it yourself if it is` };
}

function staysLines(input: PlanInput, configFolder: string): string[] {
  const checkout = readOrEmpty(join(input.home, PROGRAM_DIR, CHECKOUT_POINTER)).trim();
  return [
    ...(dirname(input.configPath) === configFolder ? [] : [`the config file ${input.configPath} (not in the default folder)`]),
    ...(checkout === "" ? [] : [`the repository checkout ${checkout}: delete it yourself when you no longer want it`]),
    "the backups of Claude Code settings files that Fardesk wrote next to them (settings.json.fardesk-bak-*)",
    "attachments in .fardesk folders inside your project folders",
    "the Fardesk app on your phone: remove this computer there, or delete the app",
    "chats and their transcripts in the Claude homes",
    ...(input.platform === "linux" ? ["linger for your user (`loginctl disable-linger` turns it off if nothing else needs it)"] : []),
  ];
}

export async function buildPlan(input: PlanInput): Promise<UninstallPlan> {
  const { home, config } = input;
  const stateDir = config?.stateDir ?? join(home, STATE_DIR);
  const scope: UninstallScope = { home, config, stateDir, now: input.now };
  const units = findServices(home, input.platform);
  const pids = await Promise.all(units.map(async (unit) => input.control.pid(unit)));
  const ancestors = pids.some((pid) => pid !== null) ? await input.control.ancestors() : [];
  const inside = units.find((_, index) => ancestors.includes(pids[index] ?? -1));
  const configFolder = join(home, CONFIG_DIR);
  return {
    items: [
      ...AGENT_ADAPTERS.flatMap((adapter) => adapter.cli?.uninstall?.(scope) ?? []),
      ...(units.length === 0 ? [{ verb: "gone", text: "service: no launchd agent or systemd user unit runs the Fardesk program" } as const] : []),
      ...units.flatMap((unit, index) => unitItems(input, unit, pids[index] ?? null)),
      launcherItem(home),
      targetItem(home, folder(join(home, PROGRAM_DIR), "fardeskd"), "program folder"),
      targetItem(home, folder(join(home, NODE_DIR), "fardeskd-node"), "Node.js copy"),
    ],
    kept: keptItems(home, stateDir),
    stays: staysLines(input, configFolder),
    insideDaemon: inside?.name ?? null,
  };
}
