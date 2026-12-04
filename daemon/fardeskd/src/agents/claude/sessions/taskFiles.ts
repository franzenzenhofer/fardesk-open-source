// The task files Claude Code keeps per session: <claude home>/tasks/<session id>/<n>.json. They are the exact
// current list (the transcript only holds what the model passed in), so they win over the transcript fold.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { normaliseTasks, taskOf } from "../transcript/tasks.js";
import type { TaskItem } from "../transcript/tasks.js";
import { errorCode } from "../../../core/processes.js";
import { parseJsonOrUndefined } from "../homes/files.js";
import { tasksDirOf } from "../homes/layout.js";

const TASK_FILE = /^\d+\.json$/;
const SAFE_SESSION_ID = /^[\w-]+$/;

function readTask(path: string): TaskItem | null {
  try {
    // A file that is half written right now (not JSON), or gone: the next poll sees the finished one.
    const json = parseJsonOrUndefined(readFileSync(path, "utf8"));
    return json === undefined ? null : taskOf(json);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
}

/** The session's tasks from disk, or null when the session has no task files (then the transcript decides). */
export function readTaskFiles(home: string, sessionId: string): TaskItem[] | null {
  if (!SAFE_SESSION_ID.test(sessionId)) return null;
  const dir = tasksDirOf(home, sessionId);
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => TASK_FILE.test(name));
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
  const items = names.flatMap((name) => readTask(join(dir, name)) ?? []);
  return items.length === 0 ? null : normaliseTasks(items);
}
