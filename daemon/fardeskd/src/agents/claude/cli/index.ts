// The `fardeskd` commands that belong to Claude Code (its hooks and its homes) and what `status` says about them.
import { readCrossSessionInbound } from "../sessions/crossSession.js";
import type { Config } from "../../../config/config.js";
import type { AgentCli, StatusItem } from "../../types.js";
import { runCrossSession } from "./crossSession.js";
import { runHomes, unconfiguredHomeItems } from "./homesCommands.js";
import { hookStateOf, runHooksCommand, settingsPathsOf } from "./hooks.js";
import { claudeUninstallItems } from "./uninstall.js";

function hookItem(path: string, config: Config): StatusItem {
  const state = hookStateOf(path, config);
  const fix = state.startsWith("unreadable") ? `repair ${path} (it is not valid JSON), then run fardeskd install-hooks` : "fardeskd install-hooks";
  return { area: "hooks", line: `hooks ${path}: ${state}`, ok: state === "installed", fix: state === "installed" ? null : fix };
}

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
  async status(context, config): Promise<StatusItem[]> {
    return [
      ...settingsPathsOf(config).map((path) => hookItem(path, config)),
      // Not a fault either way: it is the person's choice whether a chat in bypass mode takes messages from outside.
      ...config.claudeHomes.map(({ path: home }) => ({ area: "messages", line: `crossSessionInbound ${home}: ${readCrossSessionInbound(home) ?? "not set (a chat there that runs without permission prompts does not read messages of other chats; fardeskd cross-session accept changes that)"}`, ok: true, fix: null })),
      ...(await unconfiguredHomeItems(context, config)),
    ];
  },
  uninstall: claudeUninstallItems,
};
