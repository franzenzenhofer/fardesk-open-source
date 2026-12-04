// The Claude home layout, stated once: folder names and file patterns. Claude Code owns these names.
import { join } from "node:path";

export const SESSIONS_DIR = "sessions";
export const PROJECTS_DIR = "projects";
export const TASKS_DIR = "tasks";

/** `<pid>.json` in `sessions/`: the registry file of one running Claude process. */
export const REGISTRY_FILE = /^\d+\.json$/;
/** Any `.jsonl` file: enough to say a folder looks like a Claude home. */
export const ANY_TRANSCRIPT_FILE = /\.jsonl$/;
/** `<session id>.jsonl` in `projects/<folder>/`; capture group 1 is the session id. */
export const TRANSCRIPT_FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;

export const sessionsDirOf = (claudeHome: string): string => join(claudeHome, SESSIONS_DIR);
export const projectsDirOf = (claudeHome: string): string => join(claudeHome, PROJECTS_DIR);
export const tasksDirOf = (claudeHome: string, sessionId: string): string => join(claudeHome, TASKS_DIR, sessionId);
export const registryFileOf = (claudeHome: string, pid: number): string => join(sessionsDirOf(claudeHome), `${pid}.json`);
