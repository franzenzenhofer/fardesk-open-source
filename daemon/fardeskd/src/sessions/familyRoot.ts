// Which project folder a chat belongs to (#242): chats of one project form a family and get a family look. The
// rule needs no owner setting:
//  1. The root of the git repository the folder is in. A linked worktree (its `.git` is a file that points into
//     `<repo>/.git/worktrees/<name>`) belongs to the repository it was made from.
//  2. Else the folder itself.
//  3. No family for a catch-all folder: the filesystem root, the home folder and every folder above it, and a folder
//     that is not a repository but directly holds repositories (a folder of projects). A repository whose root is the
//     home folder (a dotfiles repository) does not count as the project of the folders below it.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isInsideOrEqual } from "../core/paths.js";
import { MS_PER_MINUTE } from "../core/time.js";

const GIT = ".git";
/** `gitdir: <path>` in the `.git` file of a linked worktree or a submodule. */
const GITDIR_LINE = /^gitdir:\s*(.+)$/m;
/** The private folder of a linked worktree inside the main repository's `.git`. */
const WORKTREE_GITDIR = /^(.*)[/\\]\.git[/\\]worktrees[/\\][^/\\]+[/\\]?$/;

type Kind = "dir" | "file" | null;

function kindOf(path: string): Kind {
  try {
    const stat = statSync(path);
    if (stat.isDirectory()) return "dir";
    return stat.isFile() ? "file" : null;
  } catch {
    return null;
  }
}

/** The repository a `.git` file points to: the main repository for a linked worktree, else the folder of the file. */
function rootOfGitFile(folder: string): string {
  let text: string;
  try {
    text = readFileSync(join(folder, GIT), "utf8");
  } catch {
    return folder;
  }
  const gitdir = GITDIR_LINE.exec(text)?.[1]?.trim();
  if (gitdir === undefined) return folder;
  const main = WORKTREE_GITDIR.exec(resolve(folder, gitdir))?.[1];
  return main === undefined || main === "" ? folder : main;
}

/** The root of the repository that holds `folder`, looking up from it; null when there is none. */
export function repositoryRoot(folder: string): string | null {
  let current = resolve(folder);
  for (;;) {
    const kind = kindOf(join(current, GIT));
    if (kind === "dir") return current;
    if (kind === "file") return rootOfGitFile(current);
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

/** True for a folder that directly holds at least one repository. */
function holdsRepositories(folder: string): boolean {
  let names: string[];
  try {
    names = readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return false;
  }
  return names.some((name) => kindOf(join(folder, name, GIT)) !== null);
}

/** The filesystem root, the home folder and every folder above the home folder. */
function isAboveOrHome(folder: string, home: string): boolean {
  return folder === dirname(folder) || isInsideOrEqual(home, folder);
}

/** The project folder of a chat in `cwd` (see the rules on top); null when the chat belongs to no family. */
export function familyRoot(cwd: string, home: string): string | null {
  const folder = resolve(cwd);
  const homeFolder = resolve(home);
  const repository = repositoryRoot(folder);
  if (repository !== null && !isAboveOrHome(repository, homeFolder)) return repository;
  if (isAboveOrHome(folder, homeFolder) || holdsRepositories(folder)) return null;
  return folder;
}

/** Folders looked at stay known this long: a folder that becomes a repository is seen within this time. */
const KNOWN_FOR_MS = 10 * MS_PER_MINUTE;
const KNOWN_LIMIT = 2000;

/** `familyRoot` with every folder looked at once per `KNOWN_FOR_MS`: the store asks on every refresh. */
export function createFamilyRoots(home: string, now: () => number = Date.now): (cwd: string) => string | null {
  const known = new Map<string, { root: string | null; at: number }>();
  return (cwd) => {
    const hit = known.get(cwd);
    if (hit !== undefined && now() - hit.at < KNOWN_FOR_MS) return hit.root;
    if (known.size >= KNOWN_LIMIT) known.clear();
    const root = familyRoot(cwd, home);
    known.set(cwd, { root, at: now() });
    return root;
  };
}
