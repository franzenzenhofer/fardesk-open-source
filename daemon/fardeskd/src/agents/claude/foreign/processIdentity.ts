// A registry file names a pid and the time its process started. The pid alone proves nothing: after a crash the file
// can stay while the number goes to an unrelated process. Before a signal is sent, the process now running under the
// pid must be one that existed when the file was written.
import { runCommand } from "../../../config/bind.js";
import type { RunCommand } from "../../../config/bind.js";
import { MS_PER_SECOND } from "../../../core/time.js";

/** Registry times are written a moment after the process starts and ps counts whole seconds: a few seconds of slack. */
export const START_SLACK_MS = 5000;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 86_400;
const ELAPSED_FORMAT = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/;

/** `ps -o etime=` ([[dd-]hh:]mm:ss) as seconds; null when the text is something else. */
export function parseElapsed(text: string): number | null {
  const match = ELAPSED_FORMAT.exec(text.trim());
  if (match === null) return null;
  const [days, hours, minutes, seconds] = [match[1], match[2], match[3], match[4]].map((part) => Number(part ?? 0));
  return (days ?? 0) * SECONDS_PER_DAY + (hours ?? 0) * SECONDS_PER_HOUR + (minutes ?? 0) * SECONDS_PER_MINUTE + (seconds ?? 0);
}

/**
 * True when a process that started at `processStartMs` can be the one a registry entry written last at `writtenAtMs`
 * describes. A process that started LATER than the entry was written cannot be its writer: it got the pid afterwards.
 */
export function startedNoLaterThan(processStartMs: number, writtenAtMs: number): boolean {
  return processStartMs <= writtenAtMs + START_SLACK_MS;
}

/**
 * False when the process under `pid` started after the registry entry (`startedAtMs`, epoch ms) was written, so it is
 * another process that got the number. A process that cannot be read counts as not the same: nothing is signalled.
 */
export async function startedBefore(pid: number, startedAtMs: number, run: RunCommand = runCommand): Promise<boolean> {
  let output: string;
  try {
    output = await run("ps", ["-o", "etime=", "-p", String(pid)]);
  } catch {
    return false;
  }
  const elapsed = parseElapsed(output);
  if (elapsed === null) return false;
  return startedNoLaterThan(Date.now() - elapsed * MS_PER_SECOND, startedAtMs);
}
