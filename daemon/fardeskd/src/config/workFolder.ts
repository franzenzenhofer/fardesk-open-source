// The folder a new chat works in (#238). The operating system reports a missing working folder of a new process as a
// missing program ("spawn codex ENOENT"), which names the wrong thing. So the folder is checked once, before any agent
// process starts, and a process that still cannot start says which of the two is missing: the folder or the program.
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, sep } from "node:path";
import { FardeskError } from "../core/errors.js";
import { errorCode } from "../core/processes.js";
import { expandHome } from "./homePath.js";

/** The path as the app shows it: the home folder as "~". */
export function shortHome(path: string, home: string = homedir()): string {
  if (path === home) return "~";
  return path.startsWith(`${home}${sep}`) ? `~${path.slice(home.length)}` : path;
}

function isFolder(path: string): boolean | null {
  try {
    return statSync(path).isDirectory();
  } catch {
    return null;
  }
}

/** Why `path` cannot be the working folder of a chat on this computer, in words; null when it can. */
function folderProblem(path: string): string | null {
  const shown = shortHome(path);
  if (!isAbsolute(path)) return `"${shown}" is not a full path. Pick a folder on this computer.`;
  const folder = isFolder(path);
  if (folder === null) return `The folder ${shown} does not exist on this computer. Pick a folder on this computer.`;
  return folder ? null : `${shown} is not a folder. Pick a folder on this computer.`;
}

/** The working folder of a new chat with "~" expanded, as every agent then starts in it; `invalid_request` in words when it is not a folder on this computer. */
export function workFolder(cwd: string): string {
  const path = expandHome(cwd);
  const problem = folderProblem(path);
  if (problem !== null) throw new FardeskError("invalid_request", problem);
  return path;
}

/** The words for a program that is not there. */
export const programMissing = (command: string): string =>
  `The program "${shortHome(command)}" was not found on this computer. Install it, or put it on the PATH of the Fardesk service.`;

/** What a process that could not start ends with: ENOENT names the folder when that is the missing one, else the program; any other error stays as it is. */
export function startError(error: Error, job: { command: string; cwd: string }): Error {
  if (errorCode(error) !== "ENOENT") return error;
  const problem = folderProblem(job.cwd);
  return problem === null ? new FardeskError("unsupported", programMissing(job.command)) : new FardeskError("invalid_request", problem);
}
