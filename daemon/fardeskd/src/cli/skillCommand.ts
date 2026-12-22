// `fardeskd install-skill [--dry-run]` and `uninstall-skill`: the Fardesk skill in the skills folder of every coding agent
// on this computer, and what `status` and `uninstall` say about it. Each agent names its folders (AgentAdapter.skillFolders).
import { homedir } from "node:os";
import { AGENT_ADAPTERS } from "../agents/registry.js";
import type { StatusItem } from "../agents/types.js";
import { loadConfig } from "../config/config.js";
import type { Config } from "../config/config.js";
import { errorMessage } from "../core/errors.js";
import { distinctFolders, installSkill, removeSkill, skillPathIn, skillStateOf } from "../skill/skillCopy.js";
import type { SkillState } from "../skill/skillCopy.js";
import { EXIT_FAILURE, EXIT_OK } from "./types.js";
import type { CommandContext, UninstallItem, UninstallScope } from "./types.js";

const STATE_WORDS: Record<SkillState, string> = {
  installed: "installed",
  older: "an older copy",
  missing: "not installed",
  foreign: "another skill has this name, left alone",
  link: "a symbolic link, left alone",
};
const DRY_WORDS: Record<SkillState, string> = { ...STATE_WORDS, installed: "no change", older: "would be updated", missing: "would be installed" };

export const skillFoldersOf = (config: Config | null, home: string): string[] => distinctFolders(AGENT_ADAPTERS.flatMap((adapter) => adapter.skillFolders(config, home)));

const homeOf = (context: CommandContext): string => context.io.env["HOME"] ?? homedir();

/** Does `step` in every folder. One folder that cannot be written (a read-only home) is named and does not stop the others. */
function inEveryFolder(context: CommandContext, step: (folder: string) => string): number {
  let failed = false;
  const folders = skillFoldersOf(loadConfig(context.configPath), homeOf(context));
  if (folders.length === 0) context.io.stdout("no coding agent with a skills folder was found on this computer");
  for (const folder of folders) {
    try {
      context.io.stdout(`skill ${skillPathIn(folder)}: ${step(folder)}`);
    } catch (error) {
      failed = true;
      context.io.stderr(`skill ${skillPathIn(folder)}: failed: ${errorMessage(error)}`);
    }
  }
  return failed ? EXIT_FAILURE : EXIT_OK;
}

export function runInstallSkill(context: CommandContext): number {
  return inEveryFolder(context, (folder) => {
    if (context.dryRun) return DRY_WORDS[skillStateOf(folder)];
    const change = installSkill(folder);
    return change === "left alone" ? STATE_WORDS[skillStateOf(folder)] : change;
  });
}

export const runUninstallSkill = (context: CommandContext): number => inEveryFolder(context, removeSkill);

/** The state of the copy in `folder`, or why it cannot be read: one such folder must not end `status` or `uninstall`. */
function readState(folder: string): { state: SkillState } | { unreadable: string } {
  try {
    return { state: skillStateOf(folder) };
  } catch (error) {
    return { unreadable: errorMessage(error) };
  }
}

export function skillStatusItems(config: Config, home: string): StatusItem[] {
  return skillFoldersOf(config, home).map((folder) => {
    const read = readState(folder);
    if ("unreadable" in read) return { area: "skill", line: `skill ${skillPathIn(folder)}: cannot be read (${read.unreadable})`, ok: false, fix: `make ${folder} readable for this user, then run fardeskd install-skill` };
    const wrong = read.state === "missing" || read.state === "older";
    return { area: "skill", line: `skill ${skillPathIn(folder)}: ${STATE_WORDS[read.state]}`, ok: !wrong, fix: wrong ? "fardeskd install-skill" : null };
  });
}

export function skillUninstallItems({ config, home }: UninstallScope): UninstallItem[] {
  return skillFoldersOf(config, home).map((folder): UninstallItem => {
    const path = skillPathIn(folder);
    const read = readState(folder);
    if ("unreadable" in read) return { verb: "left alone", text: `skill ${path}: cannot be read (${read.unreadable})` };
    const { state } = read;
    if (state === "missing") return { verb: "gone", text: `Fardesk skill: no ${path}` };
    if (state === "foreign" || state === "link") return { verb: "left alone", text: `skill ${path}: ${state === "link" ? "a symbolic link (not followed)" : "it is not the one Fardesk installed"}` };
    return { verb: "remove", text: `Fardesk skill ${path}`, path, run: () => removeSkill(folder) };
  });
}
