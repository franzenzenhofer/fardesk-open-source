// The working folder of one running process, as the system knows it (`lsof -Fn`: a `p<pid>` line, then `n<path>` lines).
import type { RunCommand } from "../config/bind.js";

export function folderFromLsof(output: string): string | null {
  return output.split("\n").find((line) => line.startsWith("n/"))?.slice(1) ?? null;
}

/** Null when `lsof` names no folder; throws when it cannot be asked (a timeout under load). */
export async function folderOfProcess(run: RunCommand, pid: number): Promise<string | null> {
  return folderFromLsof(await run("lsof", ["-a", "-d", "cwd", "-Fn", "-p", String(pid)]));
}
