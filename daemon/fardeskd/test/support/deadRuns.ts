// What a test run left that was killed: its teardown never ran, so its private tmux servers went on, some with a real
// Claude Code at a question in them, next to its other processes and its temp folder (seven servers and five folders of
// two days on 2026-12-23). A run writes its process number into its folder; the next run ends what a dead one left.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isProcessAlive } from "../../src/core/processes.js";
import { CLAUDE_HOME, encodeCwd, removeProjectFoldersOfRun, RUN_FOLDER_PREFIX } from "./projectFolders.js";
import { endTmuxServer } from "./terminals.js";

const RUN_FILE = "run.pid";
/** How the tmux folder of a test file is called (ownTmuxFolder.ts): this and six characters. */
export const TMUX_FOLDER_PREFIX = "tm-";
const NAME_CHARS = 6;
const RUN_FOLDER = new RegExp(`^${RUN_FOLDER_PREFIX}[A-Za-z0-9]{${NAME_CHARS}}$`);
/** A folder without a process number is of a version before this one: dead when nothing was added to it for so long. */
const OLD_FOLDER_MS = 3_600_000;

export function markRun(runFolder: string, pid: number = process.pid): void {
  writeFileSync(join(runFolder, RUN_FILE), String(pid));
}

/** True when the run is over. A folder that is gone says so too: something that empties the temp folder took it, and left the processes. */
function isDead(runFolder: string): boolean {
  if (!existsSync(runFolder)) return true;
  if (!statSync(runFolder).isDirectory() || statSync(runFolder).uid !== process.getuid?.()) return false;
  const file = join(runFolder, RUN_FILE);
  if (existsSync(file)) return !isProcessAlive(Number(readFileSync(file, "utf8")));
  return Date.now() - statSync(runFolder).mtimeMs > OLD_FOLDER_MS;
}

function endTmuxServersIn(runFolder: string): void {
  if (!existsSync(runFolder)) return;
  for (const name of readdirSync(runFolder).filter((entry) => entry.startsWith(TMUX_FOLDER_PREFIX))) {
    const sockets = join(runFolder, name, `tmux-${process.getuid?.() ?? 0}`);
    if (existsSync(sockets)) for (const socket of readdirSync(sockets)) endTmuxServer(join(sockets, socket));
  }
}

type Row = { pid: number; ppid: number; command: string };

function ownProcesses(): Row[] {
  const listing = execFileSync("ps", ["-x", "-ww", "-o", "pid=,ppid=,command="], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return [...listing.matchAll(/^\s*(\d+)\s+(\d+)\s+(.*)$/gmu)].map(([, pid, ppid, command = ""]) => ({ pid: Number(pid), ppid: Number(ppid), command }));
}

/** The orphans that name the folder in their command, with everything they started. One with a living parent is somebody's: an `ls` of the folder, say. */
function endProcessesOf(runFolder: string): void {
  const rows = ownProcesses();
  const ends = new Set(rows.filter(({ ppid, command }) => ppid === 1 && command.includes(`${runFolder}/`)).map(({ pid }) => pid));
  // The set grows while it is walked, down to the last grandchild.
  for (const parent of ends) for (const { pid, ppid } of rows) if (ppid === parent) ends.add(pid);
  for (const pid of ends) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // ended already
    }
  }
}

/** Every run in `root` that left a trace: a folder, an orphan that names it, or a chat of its test projects in the Claude home. */
function runsIn(root: string, claudeHome: string): string[] {
  const projects = join(claudeHome, "projects");
  const start = `${encodeCwd(root)}-`;
  const chats = existsSync(projects) ? readdirSync(projects).filter((name) => name.startsWith(start)).map((name) => name.slice(start.length, start.length + RUN_FOLDER_PREFIX.length + NAME_CHARS)) : [];
  const orphans = ownProcesses().filter(({ ppid }) => ppid === 1).flatMap(({ command }) => command.split(`${root}/`).slice(1).map((rest) => rest.split("/")[0] ?? ""));
  return [...new Set([...readdirSync(root), ...orphans, ...chats])].filter((name) => RUN_FOLDER.test(name)).sort();
}

/** Tests of failed reads and writes leave folders without permissions behind. */
function deleteFolder(runFolder: string): void {
  if (!existsSync(runFolder)) return;
  execFileSync("chmod", ["-R", "u+rwX", runFolder], { stdio: "ignore" });
  rmSync(runFolder, { recursive: true, force: true, maxRetries: 3 });
}

/** Ends every dead run of `root`: its tmux servers, its processes, its Claude project folders and its folder. Returns the folders. */
export function endDeadRuns(root: string, claudeHome: string = CLAUDE_HOME): string[] {
  const realRoot = realpathSync(root);
  const folders = runsIn(realRoot, claudeHome).map((name) => join(realRoot, name)).filter(isDead);
  for (const folder of folders) {
    endTmuxServersIn(folder);
    endProcessesOf(folder);
    removeProjectFoldersOfRun(claudeHome, folder);
    deleteFolder(folder);
  }
  return folders;
}
