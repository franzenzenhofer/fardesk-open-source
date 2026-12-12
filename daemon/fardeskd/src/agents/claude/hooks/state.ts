// Whether the Claude homes of this machine carry the Fardesk hooks, and the repair that installs the missing ones.
// Without them a permission request never reaches the phone: Claude Code shows its own dialog at the computer.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../../../config/config.js";
import { FardeskError } from "../../../core/errors.js";
import { buildHookEntries, HOOK_MARKER } from "./command.js";
import type { HookEntries } from "./command.js";
import { installHooks } from "./installer.js";
import { HOOK_SOCKET_FILE } from "./socket.js";

const SETTINGS_FILE = "settings.json";
export const settingsPathOf = (home: string): string => join(home, SETTINGS_FILE);

type HookConfig = Pick<Config, "stateDir" | "permissionTimeoutSeconds">;

export const hookEntriesOf = (config: HookConfig): HookEntries =>
  buildHookEntries({ socketPath: join(config.stateDir, HOOK_SOCKET_FILE), permissionTimeoutSeconds: config.permissionTimeoutSeconds });

/** "stale": a Fardesk hook is there, but not the command this daemon would write now (an old state folder, other timeouts): repaired like a missing one. */
export type HookState = "installed" | "stale" | "partial" | "not installed" | "no settings file" | `unreadable (${string})`;

function missingFile(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

type Fingerprint = { mtimeMs: number; size: number; ino: number };
const stateByFile = new Map<string, { fingerprint: Fingerprint; wanted: string; state: HookState }>();

const fingerprintOf = (path: string): Fingerprint | null => {
  const stats = statSync(path, { throwIfNoEntry: false });
  return stats === undefined ? null : { mtimeMs: stats.mtimeMs, size: stats.size, ino: stats.ino };
};

const sameFile = (a: Fingerprint, b: Fingerprint): boolean => a.mtimeMs === b.mtimeMs && a.size === b.size && a.ino === b.ino;

/** Machine health asks for this on every call: a settings file that did not change (time, size, inode) keeps its answer, so it is read and parsed once. */
export function hookStateOf(settingsPath: string, config: HookConfig): HookState {
  const fingerprint = fingerprintOf(settingsPath);
  if (fingerprint === null) return "no settings file";
  // The answer depends on the command this daemon would write now (state folder, timeouts), so that is part of the cache key.
  const wanted = JSON.stringify(hookEntriesOf(config));
  const known = stateByFile.get(settingsPath);
  if (known !== undefined && known.wanted === wanted && sameFile(known.fingerprint, fingerprint)) return known.state;
  const state = readHookState(settingsPath, config);
  stateByFile.set(settingsPath, { fingerprint, wanted, state });
  return state;
}

/** Every command string registered under one event, whatever group it sits in. */
function commandsOf(groups: unknown): string[] {
  if (!Array.isArray(groups)) return [];
  const hooks = (groups as ({ hooks?: unknown } | null)[]).flatMap((group) => (Array.isArray(group?.hooks) ? (group.hooks as ({ command?: unknown } | null)[]) : []));
  return hooks.flatMap((hook) => (typeof hook?.command === "string" ? [hook.command] : []));
}

type EventState = "exact" | "stale" | "missing";

/** "exact": the command this daemon would write (socket path and timeouts included); "stale": ours by marker, but a different one. */
function eventState(registered: string[], wanted: string[]): EventState {
  if (registered.some((command) => wanted.includes(command))) return "exact";
  return registered.some((command) => command.includes(HOOK_MARKER)) ? "stale" : "missing";
}

function readHookState(settingsPath: string, config: HookConfig): HookState {
  const wanted = hookEntriesOf(config);
  try {
    const hooks = (JSON.parse(readFileSync(settingsPath, "utf8")) as { hooks?: Record<string, unknown> }).hooks ?? {};
    const states = Object.entries(wanted).map(([event, groups]) => eventState(commandsOf(hooks[event]), commandsOf(groups)));
    if (states.every((state) => state === "exact")) return "installed";
    if (states.includes("stale")) return "stale";
    return states.every((state) => state === "missing") ? "not installed" : "partial";
  } catch (error) {
    return missingFile(error) ? "no settings file" : `unreadable (${(error as Error).message})`;
  }
}

const GROUP_OR_WORLD = 0o077;

/** The hook socket lives in the state dir: refuse to wire hooks to a folder other users can read. */
export function requirePrivateStateDir(stateDir: string): void {
  const stats = statSync(stateDir, { throwIfNoEntry: false });
  if (stats === undefined || (stats.mode & GROUP_OR_WORLD) === 0) return;
  const mode = (stats.mode & 0o777).toString(8);
  throw new FardeskError("invalid_request", `state dir ${stateDir} has mode ${mode}, readable by group or others: run chmod 700 ${stateDir} first`);
}

type HomesConfig = HookConfig & Pick<Config, "claudeHomes">;

const lacksHooks = (config: HomesConfig) => (home: Config["claudeHomes"][number]): boolean =>
  hookStateOf(settingsPathOf(home.path), config) !== "installed";

/** The names of the configured Claude homes whose settings do not carry every Fardesk hook. */
export function homesWithoutHooks(config: HomesConfig): string[] {
  return config.claudeHomes.filter(lacksHooks(config)).map((home) => home.name);
}

/** One error for every home the repair could not change: `invalid_request` when each was a settings file it cannot read. */
function repairError(failures: { home: string; error: unknown }[]): FardeskError {
  const allInvalid = failures.every(({ error }) => error instanceof FardeskError && error.code === "invalid_request");
  const named = failures.map(({ home, error }) => `${home} (${error instanceof Error ? error.message : String(error)})`);
  return new FardeskError(allInvalid ? "invalid_request" : "internal", `the hooks could not be installed in ${named.join("; ")}`);
}

/**
 * Installs the hooks in every home that lacks them (the same change as `fardeskd install-hooks`, with its backup) and
 * answers the homes still without. A home that cannot be changed does not stop the others (#316): every home is tried,
 * then the failures are reported together.
 */
export function repairHooks(config: HomesConfig, now: Date): string[] {
  requirePrivateStateDir(config.stateDir);
  const entries = hookEntriesOf(config);
  const failures: { home: string; error: unknown }[] = [];
  for (const home of config.claudeHomes.filter(lacksHooks(config))) {
    try {
      installHooks(settingsPathOf(home.path), entries, now);
    } catch (error) {
      failures.push({ home: `${home.name} (${home.path})`, error });
    }
  }
  if (failures.length > 0) throw repairError(failures);
  return homesWithoutHooks(config);
}
