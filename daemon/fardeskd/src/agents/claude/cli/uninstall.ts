// What `fardeskd uninstall` undoes in the Claude homes: the Fardesk hooks (other hooks stay) and `crossSessionInbound`
// where `fardeskd cross-session accept` set it. A value nobody recorded is left alone: it may be the owner's own.
// The homes are the configured ones (or ~/.claude when the config cannot be read) plus every folder of the home folder
// whose settings carry a Fardesk hook: a home added once stays found when the config is gone already.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homePaths } from "../../../config/claudeHomes.js";
import { canonicalPath } from "../homes/discover.js";
import { realInside } from "../../../cli/uninstallPaths.js";
import type { UninstallItem, UninstallScope } from "../../../cli/types.js";
import { HOOK_MARKER } from "../hooks/command.js";
import { readSettings, rewriteSettings, uninstallHooks } from "../hooks/installer.js";
import { settingsPathOf } from "../hooks/state.js";
import { CROSS_SESSION_KEY, readCrossSessionInbound } from "../sessions/crossSession.js";
import { homesFardeskAccepted } from "../sessions/crossSessionRecord.js";
import { describeResult } from "./hooks.js";

const DEFAULT_HOME = ".claude";

function hooksItem(scope: UninstallScope, path: string): UninstallItem {
  if (!existsSync(path)) return { verb: "gone", text: `Fardesk hooks: no ${path}` };
  if (!realInside(scope.home, path)) return { verb: "left alone", text: `Fardesk hooks in ${path}: the file is outside the home folder (remove the entries with ${HOOK_MARKER} by hand)` };
  let hooks: unknown;
  try {
    hooks = readSettings(path)?.["hooks"];
  } catch (error) {
    return { verb: "left alone", text: `Fardesk hooks in ${path}: ${(error as Error).message}` };
  }
  if (!JSON.stringify(hooks ?? {}).includes(HOOK_MARKER)) return { verb: "gone", text: `Fardesk hooks: none in ${path}` };
  return { verb: "edit", text: `Fardesk hooks in ${path} (other hooks stay; a backup is written next to it)`, run: () => describeResult(path, uninstallHooks(path, scope.now())) };
}

/** The homes where Fardesk set the value; null when its record cannot be read. */
function recordedHomes(stateDir: string): string[] | null {
  try {
    return homesFardeskAccepted(stateDir);
  } catch {
    return null;
  }
}

function crossSessionItems(scope: UninstallScope, home: string, recorded: string[] | null): UninstallItem[] {
  const value = readCrossSessionInbound(home);
  if (value === null) return [];
  const path = settingsPathOf(home);
  const setting = `${CROSS_SESSION_KEY} "${value}" in ${path}`;
  if (recorded === null) return [{ verb: "left alone", text: `${setting}: the record of who set it cannot be read` }];
  if (!recorded.includes(home)) return [{ verb: "left alone", text: `${setting}: no record that Fardesk set it (remove the line by hand if you set it for Fardesk)` }];
  if (!realInside(scope.home, path)) return [{ verb: "left alone", text: `${setting}: the file is outside the home folder` }];
  const unset = (settings: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(settings).filter(([key]) => key !== CROSS_SESSION_KEY));
  return [{ verb: "edit", text: `${setting} (Fardesk set it)`, run: () => `${path}: ${rewriteSettings(path, unset, scope.now()).changed ? `${CROSS_SESSION_KEY} removed` : "unchanged"}` }];
}

function carriesFardeskHook(home: string): boolean {
  try {
    return readFileSync(settingsPathOf(home), "utf8").includes(HOOK_MARKER);
  } catch {
    return false;
  }
}

/** The folders of the home folder (one level, symlinks not followed) whose settings.json names the Fardesk hook. */
function homesWithFardeskHooks(home: string): string[] {
  try {
    return readdirSync(home, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(home, entry.name))
      .filter(carriesFardeskHook);
  } catch {
    return [];
  }
}

function homesOf(scope: UninstallScope): string[] {
  const configured = scope.config === null ? [join(scope.home, DEFAULT_HOME)] : homePaths(scope.config.claudeHomes);
  const seen = new Set(configured.map(canonicalPath));
  return [...configured, ...homesWithFardeskHooks(scope.home).filter((home) => !seen.has(canonicalPath(home)))];
}

export function claudeUninstallItems(scope: UninstallScope): UninstallItem[] {
  const homes = homesOf(scope);
  const recorded = recordedHomes(scope.stateDir);
  return homes.flatMap((home) => [hooksItem(scope, settingsPathOf(home)), ...crossSessionItems(scope, home, recorded)]);
}
