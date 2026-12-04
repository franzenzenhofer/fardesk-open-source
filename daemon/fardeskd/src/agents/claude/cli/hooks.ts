// install-hooks, uninstall-hooks and the hook install state shown by `status`.
import type { Config } from "../../../config/config.js";
import { loadConfig } from "../../../config/config.js";
import { FardeskError } from "../../../core/errors.js";
import type { HookEntries } from "../hooks/command.js";
import { hookEntriesOf, requirePrivateStateDir, settingsPathOf } from "../hooks/state.js";
import { installHooks, uninstallHooks } from "../hooks/installer.js";
import type { InstallResult } from "../hooks/installer.js";
import { homePaths } from "../../../config/claudeHomes.js";
import { previewInstall } from "../hooks/preview.js";
import { EXIT_OK } from "../../../cli/types.js";
import type { CommandContext } from "../../../cli/types.js";

export { hookEntriesOf, hookStateOf, requirePrivateStateDir, settingsPathOf } from "../hooks/state.js";
export type { HookState } from "../hooks/state.js";

export const settingsPathsOf = (config: Config): string[] => homePaths(config.claudeHomes).map(settingsPathOf);

export function describeResult(path: string, result: InstallResult): string {
  if (!result.changed) return `${path}: unchanged`;
  const backup = result.backupPath === null ? "no backup (new file)" : `backup ${result.backupPath}`;
  return `${path}: changed ${result.events.join(", ")}; ${backup}`;
}

function printDryRun(context: CommandContext, config: Config, entries: HookEntries): number {
  for (const path of settingsPathsOf(config)) {
    const diff = previewInstall(path, entries);
    context.io.stdout(diff.length === 0 ? `${path}: dry run, no change` : `${path}: dry run, install-hooks would change:`);
    for (const line of diff) context.io.stdout(line);
  }
  return EXIT_OK;
}

export function runHooksCommand(context: CommandContext, action: "install" | "uninstall"): number {
  if (context.dryRun && action === "uninstall") throw new FardeskError("invalid_request", "--dry-run is only for install-hooks");
  const config = loadConfig(context.configPath);
  if (action === "install") requirePrivateStateDir(config.stateDir);
  const now = context.now();
  const entries = hookEntriesOf(config);
  if (context.dryRun) return printDryRun(context, config, entries);
  for (const path of settingsPathsOf(config)) {
    const result = action === "install" ? installHooks(path, entries, now) : uninstallHooks(path, now);
    context.io.stdout(describeResult(path, result));
  }
  return EXIT_OK;
}
