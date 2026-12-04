import { readFileSync } from "node:fs";
import { FardeskError } from "../../../core/errors.js";
import { editClaudeFile } from "../foreign/claudeFile.js";
import { HOOK_MARKER } from "./command.js";
import type { HookEntries } from "./command.js";

const INDENT = 2;

export type InstallResult = { changed: boolean; backupPath: string | null; events: string[] };

export type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOurs(hook: unknown): boolean {
  return isRecord(hook) && typeof hook["command"] === "string" && hook["command"].includes(HOOK_MARKER);
}

function invalid(path: string, why: string): FardeskError {
  return new FardeskError("invalid_request", `settings file ${path}: ${why}`);
}

export function parseSettings(path: string, raw: string): Json {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw invalid(path, `not valid JSON (${(error as Error).message})`);
  }
  if (!isRecord(parsed)) throw invalid(path, "top level is not an object");
  if ("hooks" in parsed && !isRecord(parsed["hooks"])) throw invalid(path, "`hooks` is not an object");
  return parsed;
}

export function readSettings(path: string): Json | null {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  return parseSettings(path, raw);
}

// Removes our hooks from every group of one event; drops groups that become empty.
function stripOurs(path: string, event: string, groups: unknown): unknown[] {
  if (!Array.isArray(groups)) throw invalid(path, `hooks.${event} is not an array`);
  const kept: unknown[] = [];
  for (const group of groups as unknown[]) {
    const inner = isRecord(group) ? group["hooks"] : undefined;
    if (!isRecord(group) || !Array.isArray(inner) || !inner.some(isOurs)) {
      kept.push(group);
      continue;
    }
    const rest = inner.filter((hook) => !isOurs(hook));
    if (rest.length > 0) kept.push({ ...group, hooks: rest });
  }
  return kept;
}

export function applyInstall(path: string, settings: Json, entries: HookEntries): Json {
  const hooks: Json = isRecord(settings["hooks"]) ? { ...settings["hooks"] } : {};
  for (const [event, groups] of Object.entries(entries)) {
    hooks[event] = [...stripOurs(path, event, hooks[event] ?? []), ...groups];
  }
  return { ...settings, hooks };
}

function applyUninstall(path: string, settings: Json): Json {
  if (!isRecord(settings["hooks"])) return settings;
  const hooks: Json = {};
  for (const [event, groups] of Object.entries(settings["hooks"])) {
    const kept = stripOurs(path, event, groups);
    if (kept.length > 0) hooks[event] = kept;
  }
  const next = { ...settings };
  if (Object.keys(hooks).length > 0) next["hooks"] = hooks;
  else delete next["hooks"];
  return next;
}

export function serialise(settings: Json): string {
  return `${JSON.stringify(settings, null, INDENT)}\n`;
}

function stamp(now: Date): string {
  return now
    .toISOString()
    .replace(/\.\d+Z$/, "")
    .replaceAll("-", "")
    .replaceAll(":", "")
    .replace("T", "-");
}

function hooksOf(settings: Json): Json {
  return isRecord(settings["hooks"]) ? settings["hooks"] : {};
}

function changedEvents(before: Json, after: Json): string[] {
  const old = hooksOf(before);
  const next = hooksOf(after);
  const names = new Set([...Object.keys(old), ...Object.keys(next)]);
  return [...names].filter((event) => JSON.stringify(old[event]) !== JSON.stringify(next[event])).sort();
}

const UNCHANGED: InstallResult = { changed: false, backupPath: null, events: [] };

/** True when writing `after` would change nothing: the same settings as before, or no file and nothing to put in one. */
function isNoChange(before: Json | null, after: Json): boolean {
  if (before === null) return Object.keys(after).length === 0;
  return serialise(before) === serialise(after);
}

/** Reads the settings file, applies `transform` and writes the result (with a copy of the bytes read) unless it changes nothing. */
function rewrite(path: string, transform: (before: Json | null) => Json, now: Date): InstallResult {
  let events: string[] = [];
  const outcome = editClaudeFile({
    path,
    backupPath: `${path}.fardesk-bak-${stamp(now)}`,
    change: (current) => {
      const before = current === null ? null : parseSettings(path, current);
      const after = transform(before);
      if (isNoChange(before, after)) return null;
      events = changedEvents(before ?? {}, after);
      return serialise(after);
    },
  });
  return outcome.written ? { changed: true, backupPath: outcome.backupPath, events } : UNCHANGED;
}

export function rewriteSettings(settingsPath: string, transform: (settings: Json) => Json, now: Date): InstallResult {
  return rewrite(settingsPath, (before) => transform(before ?? {}), now);
}

export function installHooks(settingsPath: string, entries: HookEntries, now: Date): InstallResult {
  return rewrite(settingsPath, (before) => applyInstall(settingsPath, before ?? {}, entries), now);
}

export function uninstallHooks(settingsPath: string, now: Date): InstallResult {
  return rewrite(settingsPath, (before) => (before === null ? {} : applyUninstall(settingsPath, before)), now);
}
