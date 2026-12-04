// The `fardeskd` commands that belong to Claude Code (its hooks and its homes) and what `status` says about them.
import { readCrossSessionInbound } from "../sessions/crossSession.js";
import type { AgentCli } from "../../types.js";
import { runCrossSession } from "./crossSession.js";
import { printUnconfiguredHomes } from "./homesCommands.js";
import { runHomes } from "./homesCommands.js";
import { hookStateOf, runHooksCommand, settingsPathsOf } from "./hooks.js";
import { claudeUninstallItems } from "./uninstall.js";

export const claudeCli: AgentCli = {
  commands: {
    "install-hooks": (context) => runHooksCommand(context, "install"),
    "uninstall-hooks": (context) => runHooksCommand(context, "uninstall"),
    "cross-session": runCrossSession,
    homes: runHomes,
  },
  usage: [
    "  install-hooks [--dry-run]  add the Fardesk hooks to every Claude home (--dry-run: print the diff, change nothing)",
    "  uninstall-hooks        remove them again",
    "  cross-session <accept|unset>  set or remove crossSessionInbound in every Claude home settings.json",
    "  homes [add <path>]     list the Claude homes (configured and found); add one: hooks installed, running daemon reloads",
  ],
  async status(context, config): Promise<void> {
    const { io } = context;
    for (const path of settingsPathsOf(config)) io.stdout(`hooks ${path}: ${hookStateOf(path, config)}`);
    for (const { path: home } of config.claudeHomes) io.stdout(`crossSessionInbound ${home}: ${readCrossSessionInbound(home) ?? "not set"}`);
    await printUnconfiguredHomes(context, config);
  },
  uninstall: claudeUninstallItems,
};
