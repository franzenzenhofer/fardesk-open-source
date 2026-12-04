// Claude Code asks "Is this a project you trust?" the first time it starts interactively in a folder, before it writes
// anything, and its default answer is "No, exit". A chat the phone starts in a terminal window would sit behind that
// question unseen (2026-11-25: a new chat in the home folder never showed up). Picking the folder on the phone is the
// owner's answer, so the folder is marked trusted in that Claude home's config before the window opens.
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { FardeskError } from "../../../core/errors.js";
import { editClaudeFile } from "./claudeFile.js";

const INDENT = 2;

/** The config file of a Claude home: `~/.claude.json` for the default home, `<home>/.claude.json` for any other. */
export function claudeConfigFile(claudeHome: string, home: string = homedir()): string {
  const target = resolve(claudeHome);
  return target === join(home, ".claude") ? join(home, ".claude.json") : join(target, ".claude.json");
}

type ProjectEntry = Record<string, unknown> & { hasTrustDialogAccepted?: unknown };
type ClaudeConfig = Record<string, unknown> & { projects?: Record<string, ProjectEntry> };

function parseConfig(file: string, text: string | null): ClaudeConfig {
  if (text === null) return {};
  const parsed: unknown = JSON.parse(text);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${file} is not a JSON object`);
  return parsed as ClaudeConfig;
}

function requireDirectory(folder: string): void {
  if (statSync(folder, { throwIfNoEntry: false })?.isDirectory() !== true) {
    throw new FardeskError("invalid_request", `${folder} is not an existing folder: it cannot be trusted`);
  }
}

/**
 * Marks `cwd` trusted for `claudeHome`; "already" when it was, "added" when this wrote it. The folder must exist. The file is
 * Claude Code's own: it is written through the one writer for such files (real path, re-check before the rename).
 */
export function trustFolder(claudeHome: string, cwd: string, home: string = homedir()): "already" | "added" {
  const folder = resolve(cwd);
  requireDirectory(folder);
  const file = claudeConfigFile(claudeHome, home);
  const { written } = editClaudeFile({
    path: file,
    backupPath: null,
    change: (text) => {
      const config = parseConfig(file, text);
      const projects = config.projects ?? {};
      const entry = projects[folder] ?? {};
      if (entry.hasTrustDialogAccepted === true) return null;
      const next: ClaudeConfig = { ...config, projects: { ...projects, [folder]: { ...entry, hasTrustDialogAccepted: true } } };
      return `${JSON.stringify(next, null, INDENT)}\n`;
    },
  });
  return written ? "added" : "already";
}
