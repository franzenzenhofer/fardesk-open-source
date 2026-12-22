// `install-hooks --dry-run`: what installing would change in a settings.json, as a line diff. Writes nothing.
import { readSettings, applyInstall, serialise } from "./installer.js";
import type { HookEntries } from "./command.js";
import { lineDiff } from "../../../core/lineDiff.js";

/** The diff of the settings file as `install-hooks` would rewrite it (empty when nothing changes). */
export function previewInstall(settingsPath: string, entries: HookEntries): string[] {
  const before = readSettings(settingsPath) ?? {};
  return lineDiff(serialise(before), serialise(applyInstall(settingsPath, before, entries)));
}
