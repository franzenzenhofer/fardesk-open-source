// Sessions whose working folder is in the system temp folder are automation (test runs, scripts): they never
// enter the session store, so they are not listed, streamed or pushed. Tests of real claude start and end such
// sessions by the hundred and move their folders to the trash afterwards. The one exception is a chat somebody has open
// in a terminal in a temp folder of his own: it is listed while it runs, and gone from the list when it ends.
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join, relative, resolve } from "node:path";
import { z } from "zod";
import { errorCode } from "../../../core/processes.js";
import { isUnder } from "../../../sessions/visible.js";
import { parseJsonOrUndefined } from "../homes/files.js";
import { readTranscriptHead } from "./transcriptFiles.js";

/** Test override: the automation roots as a path-delimiter separated list; the default is the real temp folders. */
export const AUTOMATION_ROOTS_ENV = "FARDESK_AUTOMATION_ROOTS";

const SYSTEM_TEMP_ROOTS = ["/tmp", "/private/tmp", "/var/folders", "/private/var/folders"];

/** The path with symlinks resolved as far as it exists (a trashed folder no longer exists, its parents do). */
function canonical(path: string): string {
  const absolute = resolve(path);
  for (let probe = absolute; ; probe = dirname(probe)) {
    try {
      return join(realpathSync(probe), relative(probe, absolute));
    } catch {
      if (dirname(probe) === probe) return absolute;
    }
  }
}

type Roots = { raw: string; paths: string[]; encoded: string[] };

// Claude names a project folder after the working folder with every non-alphanumeric character replaced by "-".
export const encodeProjectDir = (path: string): string => path.replace(/[^A-Za-z0-9]/g, "-");

let cached: Roots | null = null;

function roots(): Roots {
  const override = process.env[AUTOMATION_ROOTS_ENV];
  const raw = override ?? "default roots";
  if (cached?.raw === raw) return cached;
  const listed = override === undefined ? [...SYSTEM_TEMP_ROOTS, tmpdir()] : override.split(delimiter).filter((root) => root !== "");
  const paths = [...new Set(listed.flatMap((root) => [resolve(root), canonical(root)]))];
  cached = { raw, paths, encoded: paths.map(encodeProjectDir) };
  return cached;
}

export function isAutomationCwd(cwd: string): boolean {
  const candidates = [resolve(cwd), canonical(cwd)];
  return roots().paths.some((root) => candidates.some((candidate) => isUnder(candidate, root)));
}

/** Temp folders no person starts a chat in: Fardesk's own tests ("fd-owned-...", "fdv-...") and Claude Code's scratch folder. */
const MACHINE_MADE = /^(?:fd[a-z]*-|claude-\d+$)/;
const TERMINAL_ENTRYPOINT = "cli";
const INTERACTIVE_KIND = "interactive";

function isMachineMade(cwd: string): boolean {
  const path = canonical(cwd);
  return roots().paths.some((root) => isUnder(path, root) && relative(root, path).split("/").some((part) => MACHINE_MADE.test(part)));
}

/** A running process that must stay out of the list: in a temp folder, and not a terminal somebody opened there. */
export function isAutomationProcess(process: { cwd: string; kind: string; entrypoint: string }): boolean {
  if (!isAutomationCwd(process.cwd)) return false;
  const isTerminal = process.kind === INTERACTIVE_KIND && process.entrypoint === TERMINAL_ENTRYPOINT;
  return !isTerminal || isMachineMade(process.cwd);
}

const CWD_PROBE_BYTES = 64_000;
const cwdLineSchema = z.looseObject({ cwd: z.string().min(1) });

/** The working folder named by the first line of a transcript that has one; null when the file has none or is gone. */
function firstCwdOf(transcriptPath: string): string | null {
  let head: string[];
  try {
    head = readTranscriptHead(transcriptPath, CWD_PROBE_BYTES);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
  for (const raw of head) {
    const parsed = cwdLineSchema.safeParse(parseJsonOrUndefined(raw));
    if (parsed.success) return parsed.data.cwd;
  }
  return null;
}

// A project folder name is ambiguous: "-tmp-work" is both /tmp/work and /tmp-work. Decided once per folder.
const verdictByProjectDir = new Map<string, boolean>();

function decidedByCwd(projectDir: string, name: string, transcriptPath: string): boolean | null {
  const key = `${roots().raw}\n${projectDir}`;
  const known = verdictByProjectDir.get(key);
  if (known !== undefined) return known;
  const cwd = firstCwdOf(transcriptPath);
  // A cwd that does not encode to this folder name (a session moved or copied) says nothing about it.
  if (cwd === null || encodeProjectDir(cwd) !== name) return null;
  const verdict = isAutomationCwd(cwd);
  verdictByProjectDir.set(key, verdict);
  return verdict;
}

/**
 * A transcript's project folder name (`-private-var-folders-...`) tells its working folder without reading the file.
 * When the name only starts with a temp root (could be a real project such as /tmp-work) and the transcript is
 * given, its own working folder decides.
 */
export function isAutomationProjectDir(projectDir: string, transcriptPath?: string): boolean {
  const name = basename(projectDir);
  const { encoded } = roots();
  if (encoded.includes(name)) return true;
  if (!encoded.some((root) => name.startsWith(`${root}-`))) return false;
  return transcriptPath === undefined ? true : (decidedByCwd(projectDir, name, transcriptPath) ?? true);
}
