// `fardeskd cross-session <accept|unset>`: sets or removes `crossSessionInbound` in every Claude home's settings.json.
// A value this command set (and that was not there before) is recorded, so `fardeskd uninstall` removes only that one.
import { loadConfig } from "../../../config/config.js";
import { homePaths } from "../../../config/claudeHomes.js";
import { rewriteSettings } from "../hooks/installer.js";
import { settingsPathOf } from "../hooks/state.js";
import { CROSS_SESSION_ACCEPT, CROSS_SESSION_KEY } from "../sessions/crossSession.js";
import { noteCrossSession } from "../sessions/crossSessionRecord.js";
import { EXIT_OK, EXIT_USAGE } from "../../../cli/types.js";
import type { CommandContext } from "../../../cli/types.js";

const ACTIONS = ["accept", "unset"] as const;

/** The settings with every other key as it was and no `crossSessionInbound`: for `unset` and for `fardeskd uninstall`. */
export function withoutCrossSession(settings: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(settings).filter(([key]) => key !== CROSS_SESSION_KEY));
}

export function runCrossSession(context: CommandContext): number {
  const action = ACTIONS.find((candidate) => candidate === context.target);
  if (action === undefined) {
    context.io.stderr("cross-session needs one argument: accept or unset");
    return EXIT_USAGE;
  }
  const config = loadConfig(context.configPath);
  for (const home of homePaths(config.claudeHomes)) {
    const path = settingsPathOf(home);
    // A value of the owner that accept replaced is not Fardesk's: uninstall must not remove the line for it.
    const before = { hadValue: false };
    const result = rewriteSettings(
      path,
      (settings) => {
        before.hadValue = CROSS_SESSION_KEY in settings;
        const rest = withoutCrossSession(settings);
        return action === "accept" ? { ...rest, [CROSS_SESSION_KEY]: CROSS_SESSION_ACCEPT } : rest;
      },
      context.now(),
    );
    if (action === "unset" || (result.changed && !before.hadValue)) noteCrossSession(config.stateDir, home, action === "accept");
    const backup = result.backupPath === null ? "no backup" : `backup ${result.backupPath}`;
    context.io.stdout(`${path}: ${CROSS_SESSION_KEY} ${result.changed ? `changed (${action}); ${backup}` : "unchanged"}`);
  }
  return EXIT_OK;
}
