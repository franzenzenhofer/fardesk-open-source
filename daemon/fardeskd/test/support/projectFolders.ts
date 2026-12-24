// The folders the real Claude Code makes in the Claude home for the projects of the tests, and how they go away again.
import { existsSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { CLAUDE_CONFIG_ENV } from "../../src/agents/claude/owned/claudeEnv.js";

/** How the temp folder of a test run is called (globalSetup.ts): this and six characters. */
export const RUN_FOLDER_PREFIX = "fdv-";
const RUN_FOLDER = new RegExp(`^${RUN_FOLDER_PREFIX}[A-Za-z0-9]{6}$`);

/** The home whose login the person running the tests uses: the one Claude Code itself picks (CLAUDE_CONFIG_DIR, else ~/.claude). */
export const CLAUDE_HOME = process.env[CLAUDE_CONFIG_ENV] ?? join(homedir(), ".claude");

export function encodeCwd(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, "-");
}

/** True when `path` (or the folder it resolves to) lies inside the test run's temp folder. */
function insideTestTemp(path: string): boolean {
  const roots = [tmpdir(), realpathSync(tmpdir())];
  const forms = existsSync(path) ? [path, realpathSync(path)] : [path];
  return forms.some((form) => roots.some((root) => form.startsWith(`${root}/`)));
}

/**
 * Deletes the Claude project folders a test project left in the Claude home (#440): the transcripts of its test
 * sessions, and the plan files of those sessions (#581). Only for a `cwd` inside the test temp folder, so the folder
 * of a real project can never match; anything else throws and deletes nothing.
 */
export function removeProjectFolders(cwd: string, claudeHome: string = CLAUDE_HOME): void {
  if (!insideTestTemp(cwd)) throw new Error(`not a test project inside the temp folder: ${cwd}`);
  removeFoldersStartingWith(encodeCwd(cwd), claudeHome);
}

/**
 * What the tests of this run left after all: a Claude process that ends late writes its transcript once more, after its
 * test cleaned up. Only the run's own temp folder counts; without one it throws and deletes nothing.
 */
export function removeProjectFoldersOfRun(claudeHome: string = CLAUDE_HOME, runFolder: string = tmpdir()): void {
  if (!RUN_FOLDER.test(basename(runFolder))) throw new Error(`not the temp folder of a test run: ${runFolder}`);
  removeFoldersStartingWith(encodeCwd(`${existsSync(runFolder) ? realpathSync(runFolder) : runFolder}/`), claudeHome);
}

function removeFoldersStartingWith(prefix: string, claudeHome: string): void {
  const projects = join(claudeHome, "projects");
  if (!existsSync(projects)) return;
  for (const name of readdirSync(projects).filter((entry) => entry.startsWith(prefix))) {
    const folder = join(projects, name);
    removePlansOf(readdirSync(folder).filter((entry) => entry.endsWith(TRANSCRIPT_SUFFIX)).map((entry) => entry.slice(0, -TRANSCRIPT_SUFFIX.length)), claudeHome);
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  }
}

const TRANSCRIPT_SUFFIX = ".jsonl";

/** Claude Code names a chat's plan file `<words>-of-<session id>.md` (seen on 2.1.355). */
function removePlansOf(sessionIds: string[], claudeHome: string): void {
  const plans = join(claudeHome, "plans");
  if (!existsSync(plans)) return;
  for (const name of readdirSync(plans).filter((entry) => sessionIds.some((id) => entry.endsWith(`-of-${id}.md`)))) {
    rmSync(join(plans, name), { force: true });
  }
}
