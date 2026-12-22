// The Fardesk skill (skills/fardesk/SKILL.md): one source file in this package, copied into the skills folder of every
// coding agent on this computer. A copy carries a marker line right after its front matter, so ours is recognised after an
// update changed the text; a skill of the same name without it (also one that only quotes it), and any symbolic link,
// belongs to the person and is never written or removed.
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export const SKILL_NAME = "fardesk";
export const SKILL_FILE = "SKILL.md";
/** The skills folder several coding agents read, in the home folder. */
export const SHARED_SKILLS = ".agents/skills";
export const SKILL_MARKER = "<!-- fardesk-skill: installed by fardeskd.";
/** What an install writes before the rename; one that was cut short leaves it behind. */
const HALF_WRITTEN = /^\.fardesk-skill-[0-9a-f-]{36}\.tmp$/;
const FRONT_MATTER = "---\n";
const SOURCE = new URL(`../../skills/${SKILL_NAME}/${SKILL_FILE}`, import.meta.url);

/** "older": our copy with another text (an earlier version, or edited). "foreign": a skill of that name that is not ours. */
export type SkillState = "installed" | "older" | "missing" | "foreign" | "link";
export type SkillChange = "installed" | "updated" | "unchanged" | "left alone";

export const skillSource = (): string => readFileSync(SOURCE, "utf8");
export const skillPathIn = (folder: string): string => join(folder, SKILL_NAME, SKILL_FILE);

function realFolder(folder: string): string {
  try {
    return realpathSync(folder);
  } catch {
    const parent = dirname(folder);
    return parent === folder ? folder : join(realFolder(parent), basename(folder));
  }
}

/** Every real folder once: two homes may share one skills folder through a symbolic link. */
export const distinctFolders = (folders: readonly string[]): string[] => [...new Set(folders.map(realFolder))];

function isOurs(text: string): boolean {
  const end = text.indexOf(`\n${FRONT_MATTER}`);
  return text.startsWith(FRONT_MATTER) && end !== -1 && text.startsWith(SKILL_MARKER, end + 1 + FRONT_MATTER.length);
}

const besidesHalfWritten = (own: string): string[] => readdirSync(own).filter((name) => !HALF_WRITTEN.test(name));

/** Throws when the folder or the file may not be read. */
export function skillStateOf(folder: string): SkillState {
  const own = join(folder, SKILL_NAME);
  const stats = lstatSync(own, { throwIfNoEntry: false });
  if (stats === undefined) return "missing";
  if (stats.isSymbolicLink()) return "link";
  if (!stats.isDirectory()) return "foreign";
  const file = lstatSync(join(own, SKILL_FILE), { throwIfNoEntry: false });
  if (file === undefined) return besidesHalfWritten(own).length === 0 ? "missing" : "foreign";
  if (file.isSymbolicLink()) return "link";
  if (!file.isFile()) return "foreign";
  const text = readFileSync(join(own, SKILL_FILE), "utf8");
  if (text === skillSource()) return "installed";
  return isOurs(text) ? "older" : "foreign";
}

/** Writes our copy into `folder` when it is missing or older. A reader never sees half a file: written next to it, then renamed. */
export function installSkill(folder: string): SkillChange {
  const state = skillStateOf(folder);
  if (state === "installed") return "unchanged";
  if (state === "foreign" || state === "link") return "left alone";
  const path = skillPathIn(folder);
  mkdirSync(dirname(path), { recursive: true });
  const next = join(dirname(path), `.fardesk-skill-${randomUUID()}.tmp`);
  try {
    writeFileSync(next, skillSource(), { flag: "wx" });
    renameSync(next, path);
  } catch (error) {
    rmSync(next, { force: true });
    throw error;
  }
  return state === "missing" ? "installed" : "updated";
}

/** Takes our copy away; other files in its folder stay, and the folder with them. */
export function removeSkill(folder: string): "removed" | "not there" | "left alone" {
  const state = skillStateOf(folder);
  if (state === "missing") return "not there";
  if (state !== "installed" && state !== "older") return "left alone";
  unlinkSync(skillPathIn(folder));
  const own = join(folder, SKILL_NAME);
  if (besidesHalfWritten(own).length > 0) return "removed";
  for (const name of readdirSync(own)) unlinkSync(join(own, name));
  rmdirSync(own);
  return "removed";
}
